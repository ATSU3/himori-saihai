#!/usr/bin/env python3
"""ロボット (ROS 2) と Home Assistant (MQTT) をつなぐ。
HA の MQTT Discovery で項目を名乗り, 1 秒に 1 回ようすを送り, ボタンの指示で短く動く。

安全のための決まり
  - 1 回の指示で動くのは, 決まった短い時間だけ。最後に必ず 0 を送る。通信が切れても, そこで止まる
  - MQTT が切れたら, 動いている途中でもすぐ止まる
  - 遅れて届いた古い指示 (max_age 秒より前) は捨てる。「停止」だけは, 古くても必ず聞く
  - 進む先の近くに LiDAR が物を見つけたら止まる。LiDAR の便りが無いときは動かない
接続先は環境変数で渡す: MQTT_HOST MQTT_PORT MQTT_USER MQTT_PASS ROBOT_ID ROBOT_NAME"""
import json
import math
import os
import threading
import time

import paho.mqtt.client as mqtt
import rclpy
from geometry_msgs.msg import TwistStamped
from nav_msgs.msg import Odometry
from rclpy.executors import ExternalShutdownException
from rclpy.node import Node
from rclpy.qos import qos_profile_sensor_data
from sensor_msgs.msg import BatteryState, CompressedImage, LaserScan
from std_msgs.msg import ColorRGBA, String

RID = os.environ.get('ROBOT_ID', 'himori_1')
BASE, DISC = f'himori/{RID}', 'homeassistant'
DEVICE = {'identifiers': [RID], 'name': os.environ.get('ROBOT_NAME', '灯守 壱号'), 'manufacturer': 'HIMORI', 'model': '灯守 HIMORI'}
STEPS = {'小': (0.05, 15), '中': (0.10, 30), '大': (0.20, 60)}      # 1 回の指示で動く m / 度
LIN, ANG = 0.10, 0.8                                               # 動く速さ m/s, rad/s
MOVES = {'tele_fwd': (LIN, 0.0, '前へ', 'mdi:arrow-up-bold'), 'tele_back': (-LIN, 0.0, '後ろへ', 'mdi:arrow-down-bold'),
         'tele_left': (0.0, ANG, '左に回る', 'mdi:rotate-left'), 'tele_right': (0.0, -ANG, '右に回る', 'mdi:rotate-right')}
EFFECTS = {'ともす': 'steady', 'ろうそく': 'candle', 'よぶ': 'call'}
WARM = [255, 180, 107]                                             # この色は「電球色」として akari に渡す
VOLTS = [(12.6, 100), (12.4, 90), (12.2, 80), (12.0, 70), (11.85, 60), (11.7, 50), (11.55, 40), (11.4, 30), (11.25, 20), (11.1, 12), (10.8, 5), (10.5, 0)]


def percent(v):
    """3 セル LiPo の電圧 -> だいたいの残り %"""
    if v >= VOLTS[0][0]:
        return 100
    for (v1, p1), (v2, p2) in zip(VOLTS, VOLTS[1:]):
        if v >= v2:
            return round(p2 + (p1 - p2) * (v - v2) / (v1 - v2))
    return 0


def split_command(text, now, max_age):
    """'tele_fwd@1700000000.0' -> (指示, 新しいか)。時刻が無い, 読めない, 古い, 未来すぎる指示は新しくない扱い"""
    name, _, t = text.partition('@')
    try:
        return name, abs(now - float(t)) <= max_age
    except ValueError:
        return name, False


def blocked(points, v, w, front=0.125, rear=0.172, half=0.16, margin=0.20, touch=0.19):
    """進む先に物があるか。points は車輪の中心から見た (x, y) m。1 点だけの雑音では止めない"""
    if v > 0:
        hit = [1 for x, y in points if 0.0 < x < front + margin and abs(y) < half]
    elif v < 0:
        hit = [1 for x, y in points if -rear - margin < x < 0.0 and abs(y) < half]
    else:
        hit = [1 for x, y in points if w and math.hypot(x, y) < touch]
    return len(hit) >= 2


class Bridge(Node):
    def __init__(self, client):
        super().__init__('saihai_bridge')
        p = lambda n, d: self.declare_parameter(n, d).value
        self.c, self.max_age, self.lidar_x, self.lidar_yaw = client, p('max_age', 1.5), p('lidar_x', -0.032), p('lidar_yaw', 0.0)
        self.guard, self.cam_period = p('guard', True), 1.0 / max(0.1, p('camera_fps', 2.0))
        self.s = {'note': '通常', 'speed': 0.0, 'heading': 0.0, 'x': 0.0, 'y': 0.0, 'nearest': None, 'battery_v': None, 'battery_pct': None, 'cpu_temp': None}
        self.points, self.scan_t, self.gen, self.seq, self.step, self.cam_t, self.moving = [], 0.0, 0, 0, '小', 0.0, False
        self.lock = threading.Lock()
        self.lamp = {'state': 'ON', 'brightness': 153, 'color_mode': 'rgb', 'color': dict(zip('rgb', WARM)), 'effect': 'ろうそく'}
        self.vel = self.create_publisher(TwistStamped, p('cmd_topic', 'cmd_vel'), 10)
        self.mode, self.color = self.create_publisher(String, 'akari/mode', 10), self.create_publisher(ColorRGBA, 'akari/color', 10)
        self.create_subscription(BatteryState, 'battery_state', self.on_batt, qos_profile_sensor_data)
        self.create_subscription(Odometry, 'odom', self.on_odom, qos_profile_sensor_data)
        self.create_subscription(LaserScan, 'scan', self.on_scan, qos_profile_sensor_data)
        self.create_subscription(CompressedImage, p('camera_topic', 'camera/image_raw/compressed'), self.on_image, qos_profile_sensor_data)
        self.create_timer(1.0, self.report)

    # ---- ロボットのようす
    def on_batt(self, m):
        if math.isfinite(m.voltage) and m.voltage > 5.0:                # 5V 未満は USB 給電中など
            self.s.update(battery_v=round(float(m.voltage), 2), battery_pct=percent(m.voltage))

    def on_odom(self, m):
        p, q = m.pose.pose.position, m.pose.pose.orientation
        self.s.update(x=round(p.x, 2), y=round(p.y, 2), speed=round(m.twist.twist.linear.x, 3),
                      heading=round(math.degrees(math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z)))))

    def on_scan(self, m):
        pts, near = [], None
        for i, r in enumerate(m.ranges):
            if math.isfinite(r) and r > max(m.range_min, 0.05):
                near = r if near is None else min(near, r)
                if r < 0.8:
                    a = m.angle_min + i * m.angle_increment + self.lidar_yaw
                    pts.append((self.lidar_x + r * math.cos(a), r * math.sin(a)))
        self.points, self.scan_t = pts, time.monotonic()
        self.s['nearest'] = None if near is None else round(near, 2)

    def on_image(self, m):
        now = time.monotonic()
        if now - self.cam_t >= self.cam_period and self.cam and self.cam.is_connected():
            self.cam_t = now
            try:
                busy = self.cam_last is not None and not self.cam_last.is_published()
            except (RuntimeError, ValueError):                           # 切れた瞬間に送った絵。もう待たない
                busy = False
            if not busy:                                                 # 回線が遅いときは絵を捨て, ためない
                self.cam_last = self.cam.publish(f'{BASE}/camera', bytes(m.data))
    cam = cam_last = None

    def report(self):
        try:
            with open('/sys/class/thermal/thermal_zone0/temp') as f:
                self.s['cpu_temp'] = round(int(f.read()) / 1000, 1)
        except (OSError, ValueError):
            pass
        self.seq += 1
        self.c.publish(f'{BASE}/state', json.dumps({**self.s, 'seq': self.seq, 't': time.strftime('%Y-%m-%dT%H:%M:%S%z')}, ensure_ascii=False))

    def note(self, text):
        if text != self.s['note']:
            self.s['note'] = text
            self.report()

    # ---- 動き
    def send(self, v, w):
        z = TwistStamped()
        z.header.stamp, z.header.frame_id = self.get_clock().now().to_msg(), 'base_link'
        z.twist.linear.x, z.twist.angular.z = float(v), float(w)
        self.vel.publish(z)

    def why_not(self, v, w):
        if not self.guard:
            return None
        if time.monotonic() - self.scan_t > 1.0:
            return 'LiDAR の便りが無いので動けません'
        return '近くに物があるので止まりました' if blocked(self.points, v, w) else None

    def move(self, name):
        v, w = MOVES[name][:2]
        dist, deg = STEPS[self.step]
        dur = dist / LIN if v else math.radians(deg) / ANG
        with self.lock:
            self.gen += 1
            gen = self.gen
        threading.Thread(target=self.run, args=(gen, v, w, dur), daemon=True).start()

    def run(self, gen, v, w, dur):
        end, why = time.monotonic() + dur, None
        while time.monotonic() < end:
            why = self.why_not(v, w)
            with self.lock:                                             # 停止と入れ違いに, 動く指示を出さない
                if self.gen != gen:
                    return
                if why:
                    break
                self.moving = True
                self.send(v, w)
            time.sleep(0.05)
        self.halt(only=gen)
        self.note(why or '通常')

    def halt(self, only=None):
        with self.lock:
            if only is not None and self.gen != only:
                return
            self.gen += 1
            self.moving = False
            for _ in range(3):
                self.send(0.0, 0.0)

    # ---- 灯り
    def light(self, d):
        L = self.lamp
        if d.get('state') in ('ON', 'OFF'):
            L['state'] = d['state']
        if d.get('effect') in EFFECTS:
            L['effect'] = d['effect']
        if isinstance(d.get('brightness'), (int, float)):
            L['brightness'] = int(min(255, max(1, d['brightness'])))
        if isinstance(d.get('color'), dict) and all(isinstance(d['color'].get(k), (int, float)) for k in 'rgb'):
            L['color'] = {k: int(min(255, max(0, d['color'][k]))) for k in 'rgb'}
        self.show_light()

    def show_light(self):
        L, k = self.lamp, self.lamp['brightness'] / 255.0
        rgb = [L['color'][c] for c in 'rgb']
        warm = rgb == WARM
        self.color.publish(ColorRGBA(**{c: 0.0 if warm else v / 255.0 * k for c, v in zip('rgb', rgb)}, a=k if warm else 0.0))
        self.mode.publish(String(data=EFFECTS[L['effect']] if L['state'] == 'ON' else 'off'))
        self.c.publish(f'{BASE}/akari', json.dumps(L, ensure_ascii=False), retain=True)

    # ---- HA からの指示
    def command(self, text):
        name, fresh = split_command(text, time.time(), self.max_age)
        if name == 'stop':
            self.halt()
            self.note('通常')
        elif name in MOVES:
            if fresh:
                self.move(name)
            else:
                self.note('遅れて届いた指示なので、動きませんでした')
        self.get_logger().info(f'指示: {name}{"" if fresh else " (古い)"}')

    def message(self, topic, body):
        if topic.endswith('/cmd'):
            self.command(body)
        elif topic.endswith('/step/set') and body in STEPS:
            self.step = body
            self.c.publish(f'{BASE}/step', body, retain=True)
        elif topic.endswith('/akari/set'):
            d = json.loads(body)
            if isinstance(d, dict):
                self.light(d)


def discovery():
    """HA に名乗る項目。{(種類, 名前): 設定}"""
    common = {'availability_topic': f'{BASE}/availability', 'device': DEVICE}
    out = {}

    def add(kind, key, name, **k):
        out[kind, key] = {**common, 'name': name, 'unique_id': f'{RID}_{key}', 'default_entity_id': f'{kind}.{RID}_{key}', **k}
    for key, name, unit, cls, icon in (
            ('battery_v', '電池の電圧', 'V', 'voltage', None), ('battery_pct', '電池の残り(目安)', '%', 'battery', None), ('speed', '速さ', 'm/s', 'speed', None),
            ('heading', '向き', '°', None, 'mdi:compass'), ('x', '位置 X', 'm', 'distance', None), ('y', '位置 Y', 'm', 'distance', None),
            ('nearest', '近い障害物', 'm', 'distance', 'mdi:radar'), ('cpu_temp', '頭脳の温度', '°C', 'temperature', None)):
        add('sensor', key, name, state_topic=f'{BASE}/state', value_template=f'{{{{ value_json.{key} }}}}', unit_of_measurement=unit, state_class='measurement',
            **({'device_class': cls} if cls else {}), **({'icon': icon} if icon else {}))
    add('sensor', 'note', '知らせ', state_topic=f'{BASE}/state', value_template='{{ value_json.note }}', icon='mdi:message-text')
    add('sensor', 'rx', '最後の便り', state_topic=f'{BASE}/state', value_template='{{ value_json.t }}', device_class='timestamp')
    for key, (_v, _w, name, icon) in MOVES.items():                      # 指示に HA の時刻を付け, 遅れて届いたものを見分ける
        add('button', key, name, command_topic=f'{BASE}/cmd', payload_press=key, command_template='{{ value }}@{{ now().timestamp() }}', icon=icon)
    add('button', 'stop', 'とまれ', command_topic=f'{BASE}/cmd', payload_press='stop', icon='mdi:stop-circle')
    add('select', 'tele_step', '歩幅', command_topic=f'{BASE}/step/set', state_topic=f'{BASE}/step', options=list(STEPS), icon='mdi:ruler')
    add('light', 'akari', '灯り', schema='json', command_topic=f'{BASE}/akari/set', state_topic=f'{BASE}/akari', brightness=True, supported_color_modes=['rgb'],
        effect=True, effect_list=list(EFFECTS), icon='mdi:lightbulb')
    add('camera', 'camera', 'カメラ', topic=f'{BASE}/camera')
    return out


def client(name):
    try:
        c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f'{RID}_{name}')
    except AttributeError:                                               # paho-mqtt 1.x (Ubuntu 24.04 の apt)
        c = mqtt.Client(client_id=f'{RID}_{name}')
    if os.environ.get('MQTT_USER'):
        c.username_pw_set(os.environ['MQTT_USER'], os.environ.get('MQTT_PASS', ''))
    return c


def main():
    host, port = os.environ.get('MQTT_HOST', 'localhost'), int(os.environ.get('MQTT_PORT', '1883'))
    rclpy.init()
    c, cam = client('bridge'), client('camera')                          # 絵は別の接続で送り, 「とまれ」を待たせない
    c.will_set(f'{BASE}/availability', 'offline', retain=True)
    node = Bridge(c)
    node.cam = cam

    def on_connect(cl, *_):
        for (kind, key), cfg in discovery().items():
            cl.publish(f'{DISC}/{kind}/{RID}/{key}/config', json.dumps(cfg, ensure_ascii=False), retain=True)
        cl.subscribe([(f'{BASE}/cmd', 0), (f'{BASE}/step/set', 0), (f'{BASE}/akari/set', 0)])
        cl.publish(f'{BASE}/step', node.step, retain=True)
        cl.publish(f'{BASE}/availability', 'online', retain=True)
        node.show_light()
        node.get_logger().info(f'{host}:{port} につながりました ({RID})')

    def on_disconnect(*_):
        if node.moving:
            node.halt()
            node.get_logger().warning('通信が切れたので止まりました')

    def on_message(_c, _u, m):
        try:
            node.message(m.topic, m.payload.decode())
        except Exception as e:                                           # おかしな便りで落ちない
            node.get_logger().warning(f'読めない指示: {e}')
    c.on_connect, c.on_disconnect, c.on_message = on_connect, on_disconnect, on_message
    for x in (c, cam):
        x.connect_async(host, port, keepalive=5)                         # 5 秒の keepalive: 電波が黙って切れても早く気づく
        x.loop_start()
    try:
        rclpy.spin(node)
    except (KeyboardInterrupt, ExternalShutdownException):
        pass
    finally:
        if rclpy.ok():
            node.halt()
        if c.is_connected():
            try:
                c.publish(f'{BASE}/availability', 'offline', retain=True).wait_for_publish(2)
            except (RuntimeError, ValueError):
                pass                                                     # 切れていれば, ブローカーが遺言 (will) で知らせる
        c.loop_stop()
        cam.loop_stop()
        node.destroy_node()
        rclpy.try_shutdown()


if __name__ == '__main__':
    main()
