# 灯守 采配(himori-saihai)

提灯ロボット [灯守 HIMORI](https://github.com/ATSU3/himori) を、Home Assistant から動かす操作盤です。家の外からは Tailscale を通して使います。

「采配」は、大将が兵を動かすときに振った道具の名前です。

<p align="center"><img src="docs/images/hiru.png" width="68%" alt="明るい画面。左にカメラと灯り、右に丸い操作盤"> <img src="docs/images/yoru.png" width="24%" alt="スマホの暗い画面"></p>

**[お試し画面](https://atsu3.github.io/himori-saihai/)** では、画面の中の架空のロボットを動かせます。

> 組み立てた実機では、まだ試していません。模擬のロボットで検査した段階です。最初は車輪を浮かせて試してください。

## できること

| | |
|---|---|
| 歩く | 短く押すと 1 歩、押し続けると動き続け、離すと止まる。矢印キーでも動く |
| とまれ | 触れた瞬間に送る。つながりが怪しいときでも押せる |
| 灯り | ともす、ろうそく、よぶ、消す。5 色と明るさ |
| 見る | カメラ(1 秒に約 2 枚)、近い障害物、速さ、向き、電池、頭脳の温度 |
| 声、お供 | その機能の項目が HA にある機体だけ、ボタンが出る |

## しくみ

```mermaid
flowchart LR
  A["スマホ・PC<br>采配の画面"] -- Tailscale --> B["Home Assistant<br>と Mosquitto"]
  C["灯守 HIMORI<br>Raspberry Pi 4"] -- "Tailscale / MQTT" --> B
```

ロボットから Home Assistant へつなぎに行きます。ルーターに穴を開ける設定(ポート開放)はいりません。

### 遠くから動かすときの安全

- 1 回の指示で動くのは、最長 2 秒。通信が切れても、そこで止まります。
- MQTT が切れたと分かったら、動いている途中でも止まります。
- 1.5 秒より遅れて届いた指示では動きません。「とまれ」は遅れても聞きます。
- 進む先のおよそ 20 cm に物があると止まります。LiDAR の便りが無いときは動きません。
- 画面を閉じる、別の画面へ移る、10 秒押し続ける。どの場合も「とまれ」を送ります。

LiDAR は高さ約 41 cm にあります。**座布団、敷居、段差、小さな子どもやペットの低い姿は見えません。** 見える所に人がいるときだけ動かしてください。

## 入れ方

### 1. Tailscale でつなぐ

[Tailscale](https://tailscale.com/) は、自分の機器だけの安全な通り道を作るソフトです。3 か所に入れ、同じアカウントでログインします。

- **ロボットの Raspberry Pi 4**: [公式の手順](https://tailscale.com/docs/install/linux)で入れたあと、次を実行します。出てきた URL を開いて許可します。

  ```bash
  sudo tailscale up --hostname=himori-1
  ```

- **Home Assistant**: 設定 > アドオン で「Tailscale」を入れて起動します。
- **スマホや PC**: Tailscale のアプリを入れます。

Tailscale の管理画面で、ロボットの「Disable key expiry」を選んでください。選ばないと、期限が来たときにつながらなくなります。ロボットから HA が見えるかは、`tailscale ping <HA の名前>` で分かります。

### 2. Home Assistant の準備

1. アドオン「Mosquitto broker」を入れ、MQTT の統合を有効にします。
2. ロボット専用のユーザー(例 `himori-1`)を作ります。管理者にはしません。

### 3. ロボットの準備

HIMORI の [ROS 2 の準備](https://atsu3.github.io/himori/docs/ros2.html)が済んでいる Raspberry Pi で実行します。

```bash
sudo apt install python3-paho-mqtt
cd ~/himori_ws/src && git clone https://github.com/ATSU3/himori-saihai.git
cd ~/himori_ws && colcon build --symlink-install --packages-select himori_saihai
cd src/himori-saihai/ros2/himori_saihai/systemd
sudo mkdir -p /etc/himori && sudo install -m 600 himori-saihai.env.example /etc/himori/saihai.env
sudo nano /etc/himori/saihai.env      # HA の Tailscale の IP、ユーザー、パスワード
sudo cp himori-saihai.service /etc/systemd/system/ && sudo systemctl enable --now himori-saihai
```

ロボットと HA の時計がずれていると、指示が「古い」と見なされて動きません。どちらも自動で時刻を合わせる設定にしてください。

Nav2 の `collision_monitor` と一緒に使うときは、service の `saihai_bridge.py` のうしろに `--ros-args -p cmd_topic:=cmd_vel_smoothed` を足します。そうしないと、2 つの指示がぶつかります。

### 4. 画面を入れる

**HACS を使う場合**: HACS > ︙ > カスタムリポジトリ に `https://github.com/ATSU3/himori-saihai` を、種類「ダッシュボード」で足して、ダウンロードします。

**手で入れる場合**: [`dist/himori-saihai.js`](dist/himori-saihai.js) を HA の `/config/www/` に置き、設定 > ダッシュボード > ︙ > リソース に `/local/himori-saihai.js` を「JavaScript モジュール」で足します。

そのあと新しいダッシュボードを作り、[`homeassistant/dashboard.yaml`](homeassistant/dashboard.yaml) の中身を貼ります。日没に灯りをともす例は [`automations.yaml`](homeassistant/automations.yaml) にあります。

## カードの設定

| 名前 | 中身 |
|---|---|
| `prefix` | 必ず書く。ロボットの `ROBOT_ID`(例 `himori_1`) |
| `title`、`name` | 見出しの文字 |
| `theme` | `hiru`(明るい)か `yoru`(暗い)。書かなければ HA に合わせる |
| `entities` | 項目の名前が違うときの差し替え。例 `stop: button.my_stop` |

2 台目は `ROBOT_ID=himori_2` にして、カードをもう 1 枚足します。

## HIMORI 本体と分けている理由

`himori` は、ロボットの形と、ロボットだけで動く部分です。Home Assistant がなくても作れて動きます。こちらは HA につなぎたい人だけが足すもので、HACS で画面を配るためにも、独立したリポジトリが必要です。

## 検査

```bash
# 画面: 手元で開いて、架空のロボットで試す
python3 -m http.server 8951 --bind 127.0.0.1      # http://127.0.0.1:8951/docs/
# ブリッジ: ROS 2 Jazzy の中で。名前なしで入れる MQTT ブローカーが要る
BROKER=localhost BROKER_PORT=1884 python3 test/bridge_test.py
```

## ライセンス

Apache-2.0。ロボットの部品のデータは、[himori](https://github.com/ATSU3/himori) の CERN-OHL-S-2.0 に従います。
