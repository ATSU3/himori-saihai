"""ブリッジの検査。ROS 2 Jazzy の中で, MQTT ブローカー (既定 host.docker.internal:1884, 名前なし) につないで実行する。約 40 秒。
模擬の LiDAR・電池・カメラを流し, 指示に対して /cmd_vel がどう出るかを見る。通信断は間に置いた中継を切って作る。"""
import json, math, os, socket, subprocess, sys, threading, time
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '../ros2/himori_saihai/scripts'))
import paho.mqtt.client as mqtt, rclpy
from geometry_msgs.msg import TwistStamped
from nav_msgs.msg import Odometry
from rclpy.qos import qos_profile_sensor_data as Q
from sensor_msgs.msg import BatteryState, CompressedImage, LaserScan
from std_msgs.msg import ColorRGBA, String
import saihai_bridge as B
HOST, PORT, bad = os.environ.get('BROKER', 'host.docker.internal'), int(os.environ.get('BROKER_PORT', '1884')), 0
def chk(n, ok, v=''):
    global bad; bad += not ok; print('OK ' if ok else 'NG ', n, v, flush=True)
chk('古い・時刻なし・未来の指示を見分ける', [B.split_command(x, 100., 1.5)[1] for x in ('a@99.5', 'a@90', 'a', 'a@x', 'a@110', 'a@nan')] == [True] + [False]*5)
chk('進む先だけを見る', B.blocked([(.2, 0), (.2, .05)], .1, 0) and not B.blocked([(.2, 0), (.2, .05)], -.1, 0) and not B.blocked([(.2, .4)]*2, .1, 0) and not B.blocked([(.2, 0)], .1, 0) and B.blocked([(-.3, 0)]*2, -.1, 0) and B.blocked([(0, .17)]*2, 0, .8))
chk('電池の目安', (B.percent(12.7), B.percent(12.0), B.percent(9.9)) == (100, 70, 0))
class Relay:                                                     # 切ったり, 黙って詰まらせたりできる中継
    def __init__(s): s.l = socket.create_server(('127.0.0.1', 1885)); s.up, s.stall, s.cs = True, False, []; threading.Thread(target=s.run, daemon=True).start()
    def run(s):
        while True:
            a, _ = s.l.accept()
            if not s.up: a.close(); continue
            b = socket.create_connection((HOST, PORT)); s.cs += [a, b]
            for x, y in ((a, b), (b, a)): threading.Thread(target=s.pipe, args=(x, y), daemon=True).start()
    def pipe(s, x, y):
        try:
            while d := x.recv(65536):
                while s.stall: time.sleep(.02)
                y.sendall(d)
        except OSError: pass
        for z in (x, y): z.close()
    def cut(s):
        s.up = False
        for c in s.cs:
            try: c.shutdown(socket.SHUT_RDWR)
            except OSError: pass
        s.cs = []
R = Relay(); got = {}; cnt = {}
def msg(_c, _u, m): got[m.topic] = m.payload; cnt[m.topic] = cnt.get(m.topic, 0) + 1
ha = mqtt.Client(client_id='ha'); ha.on_message = msg; ha.connect(HOST, PORT); ha.subscribe([('himori/#', 0), ('homeassistant/#', 0)]); ha.loop_start()
P = subprocess.Popen([sys.executable, B.__file__], env={**os.environ, 'MQTT_HOST': '127.0.0.1', 'MQTT_PORT': '1885'})
rclpy.init(); n = rclpy.create_node('chk'); vel, akari = [], {}
n.create_subscription(TwistStamped, 'cmd_vel', lambda m: vel.append((time.monotonic(), m.twist.linear.x, m.twist.angular.z)), 10)
n.create_subscription(String, 'akari/mode', lambda m: akari.update(mode=m.data), 10); n.create_subscription(ColorRGBA, 'akari/color', lambda m: akari.update(c=[round(v, 2) for v in (m.r, m.g, m.b, m.a)]), 10)
ps, pb, pc, po = n.create_publisher(LaserScan, 'scan', Q), n.create_publisher(BatteryState, 'battery_state', Q), n.create_publisher(CompressedImage, 'camera/image_raw/compressed', Q), n.create_publisher(Odometry, 'odom', 10)
W = {'d': 2.0, 'front': None, 'on': True}
def feed():
    if W['on']:
        a = [2*math.pi*i/400 for i in range(400)]; ps.publish(LaserScan(angle_min=0., angle_max=2*math.pi, angle_increment=2*math.pi/400, range_min=.05, range_max=12., ranges=[W['front'] if W['front'] and math.cos(x) > .97 else W['d'] for x in a]))
    pb.publish(BatteryState(voltage=12.0)); po.publish(Odometry())
n.create_timer(.1, feed); n.create_timer(.05, lambda: pc.publish(CompressedImage(format='jpeg', data=b'\xff\xd8test\xff\xd9')))
def spin(s):
    e = time.monotonic() + s
    while time.monotonic() < e: rclpy.spin_once(n, timeout_sec=.02)
def cmd(k, age=0., wait=1.6):
    vel.clear(); t = time.monotonic(); ha.publish('himori/himori_1/cmd', k if k == 'stop' else f'{k}@{time.time()-age}'); spin(wait)
    mv = [x for x in vel if x[1] or x[2]]; return mv, (mv[-1][0]-mv[0][0] if mv else 0), bool(vel) and not vel[-1][1] and not vel[-1][2]
st = lambda: json.loads(got.get('himori/himori_1/state', b'{}'))
spin(5); D = {k: json.loads(v) for k, v in got.items() if k.startswith('homeassistant/')}
chk('HA に名乗る', len(D) == len(B.discovery()) and got.get('himori/himori_1/availability') == b'online', f'{len(D)} 項目')
chk('ようすが届く', st().get('battery_pct') == 70 and abs(st().get('nearest', 0) - 2) < .01, st())
m, t, z = cmd('tele_fwd'); chk('前へ: 5 cm 分だけ動いて止まる', z and abs(t - .5) < .12 and m[0][1:] == (.1, 0.), f'{t:.2f}s')
m, t, z = cmd('tele_left'); chk('左へ: 15 度だけ回る', z and abs(t - .327) < .12 and m[0][2] > 0, f'{t:.2f}s')
ha.publish('himori/himori_1/step/set', '大'); spin(.4); chk('歩幅が変わる', got.get('himori/himori_1/step') == '大'.encode())
ha.publish('himori/himori_1/step/set', 'へん'); spin(.3); chk('知らない歩幅は無視', got.get('himori/himori_1/step') == '大'.encode())
vel.clear(); ha.publish('himori/himori_1/cmd', f'tele_fwd@{time.time()}'); spin(.6); t0 = time.monotonic(); ha.publish('himori/himori_1/cmd', 'stop'); spin(1.2)
m = [x for x in vel if x[1]]; chk('とまれ: 途中で止まる', m and m[-1][0] - t0 < .15 and not vel[-1][1], f'{(m[-1][0]-t0)*1000:.0f}ms')
vel.clear()
for _ in range(4): ha.publish('himori/himori_1/cmd', f'tele_fwd@{time.time()}'); spin(1.0)
ha.publish('himori/himori_1/cmd', 'stop'); spin(.4); f = [x for x in vel[:-3]]; chk('続けて押すと途切れない', all(x[1] > 0 for x in f) and max(b[0]-a[0] for a, b in zip(f, f[1:])) < .2, f'{len(f)} 回')
m, *_ = cmd('tele_fwd', age=5, wait=.6); chk('5 秒遅れの指示では動かない', not m and '遅れて' in st()['note'], st()['note'])
W['front'] = .3; spin(.4); m, *_ = cmd('tele_fwd', wait=.6); chk('前が近いと進まない', not m and '近く' in st()['note'], st()['note']); m, *_ = cmd('tele_back', wait=.5); chk('後ろへは逃げられる', bool(m)); cmd('stop', wait=.2)
W['front'] = None; spin(.3); vel.clear(); ha.publish('himori/himori_1/cmd', f'tele_fwd@{time.time()}'); spin(.6); t0 = time.monotonic(); W['front'] = .3; spin(1.); m = [x for x in vel if x[1]]; chk('走っている途中で物が出たら止まる', m[-1][0] - t0 < .3, f'{(m[-1][0]-t0)*1000:.0f}ms'); W['front'] = None
W['on'] = False; spin(1.3); m, *_ = cmd('tele_fwd', wait=.5); chk('LiDAR が黙ると動かない', not m, st()['note']); W['on'] = True; spin(.4)
ha.publish('himori/himori_1/akari/set', json.dumps({'state': 'ON', 'effect': 'よぶ', 'color': {'r': 255, 'g': 180, 'b': 107}, 'brightness': 255})); spin(.4); chk('灯り: 電球色', akari == {'mode': 'call', 'c': [0, 0, 0, 1]}, akari)
ha.publish('himori/himori_1/akari/set', json.dumps({'state': 'ON', 'color': {'r': 0, 'g': 0, 'b': 255}, 'brightness': 128})); spin(.4); chk('灯り: 青を半分', akari['c'] == [0, 0, .5, 0], akari)
for x in ('{', '[]', '{"state":"ON","brightness":"x","color":3}'): ha.publish('himori/himori_1/akari/set', x)
ha.publish('himori/himori_1/akari/set', '{"state":"OFF"}'); spin(.4); chk('おかしな便りで落ちない / 消灯', akari['mode'] == 'off' and P.poll() is None)
a = cnt.get('himori/himori_1/camera', 0); spin(3); k = cnt.get('himori/himori_1/camera', 0) - a; chk('カメラは 1 秒 2 枚まで', 4 <= k <= 7, f'3 秒で {k} 枚')
vel.clear(); ha.publish('himori/himori_1/cmd', f'tele_fwd@{time.time()}'); spin(.5); t0 = time.monotonic(); R.cut(); spin(1.); m = [x for x in vel if x[1]]; chk('通信が切れたらすぐ止まる', m and m[-1][0] - t0 < .2 and not vel[-1][1], f'{(m[-1][0]-t0)*1000:.0f}ms')
R.up = True; spin(5); chk('通信が戻れば、つなぎ直す', got.get('himori/himori_1/availability') == b'online' and bool(cmd('tele_fwd')[0]))
cmd('stop', wait=.4); vel.clear(); R.stall = True; ha.publish('himori/himori_1/cmd', f'tele_back@{time.time()}'); spin(2.2); q = len([x for x in vel if x[1] or x[2]]); R.stall = False; spin(1.2)
chk('詰まっていた指示が後から届いても動かない', not q and not [x for x in vel if x[1] or x[2]] and '遅れて' in st()['note'], st()['note'])
P.terminate(); P.wait(8); spin(.5); chk('終わるときに 0 を送り、留守を告げる', got.get('himori/himori_1/availability') == b'offline')
print('不合格', bad); sys.exit(bool(bad))
