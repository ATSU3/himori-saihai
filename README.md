# 灯守 采配(himori-saihai)

提灯ロボット [灯守 HIMORI](https://github.com/ATSU3/himori) を、Home Assistant から動かす操作盤です。家の外からは Tailscale を通して使います。

「采配」は、大将が兵を動かすときに振った道具の名前です。

<p align="center"><img src="docs/images/hiru.png" width="68%" alt="明るい画面。左にカメラと灯り、右に丸い操作盤"> <img src="docs/images/yoru.png" width="24%" alt="スマホの暗い画面"></p>

**[お試し画面](https://atsu3.github.io/himori-saihai/)** では、画面の中の架空のロボットを動かせます。準備の手順は [Home Assistant の準備](https://atsu3.github.io/himori-saihai/docs/setup.html) へ。

> 組み立てた実機では、まだ試していません。模擬のロボットで検査した段階です。最初は車輪を浮かせて試してください。

## できること

| | |
|---|---|
| 歩く | 短く押すと 1 歩、押し続けると動き続け、離すと止まる。矢印キーでも動く |
| とまれ | 触れた瞬間に送る。つながりが怪しいときでも押せる |
| 灯り | ともす、ろうそく、よぶ、消す。5 色と明るさ |
| 見る | カメラ(1 秒に約 2 枚)、近い障害物、速さ、向き、電池、頭脳の温度 |
| 声、お供 | その機能の項目が HA にある機体だけ、ボタンが出る |

## しくみと、リポジトリの分け方

<p align="center"><img src="docs/images/kousei.svg" width="90%" alt="手元の画面、Home Assistant、ロボットの 3 つが Tailscale でつながる図"></p>

| リポジトリ | 中身 | 入れる場所 |
|---|---|---|
| [himori](https://github.com/ATSU3/himori) | 3D プリントの部品、組み立て、ROS 2 | ロボットのラズパイ |
| himori-saihai(ここ)の `dist/` `homeassistant/` | 操作画面、ダッシュボードの設定 | Home Assistant |
| himori-saihai の `ros2/` | ROS 2 と HA のつなぎ役 | ロボットのラズパイ |

himori だけでもロボットは動きます。Home Assistant から動かしたい人だけが、こちらを足します。HACS で画面を配るためにも、独立したリポジトリが必要です。

つなぎ役が使う ROS 2 の名前は次のとおりです。片方を直すときは、もう片方も合わせてください。

| 向き | 名前 |
|---|---|
| つなぎ役 → ロボット | `/cmd_vel`、`/akari/mode`、`/akari/color` |
| ロボット → つなぎ役 | `/scan`、`/odom`、`/battery_state`、`/camera/image_raw/compressed` |

### 遠くから動かすときの安全

- 1 回の指示で動くのは、最長 2 秒。通信が切れても、そこで止まります。
- MQTT が切れたと分かったら、動いている途中でも止まります。
- 1.5 秒より遅れて届いた指示では動きません。「とまれ」は遅れても聞きます。
- 進む先のおよそ 20 cm に物があると止まります。LiDAR の便りが無いときは動きません。
- 画面を閉じる、別の画面へ移る、10 秒押し続ける。どの場合も「とまれ」を送ります。

LiDAR は高さ約 41 cm にあります。**座布団、敷居、段差、小さな子どもやペットの低い姿は見えません。** 見える所に人がいるときだけ動かしてください。

## 入れ方

### 1. Home Assistant を用意する

HA は、ラズパイ、余っている PC、Proxmox の仮想マシンなどで動きます。ロボットのラズパイとは別の機械に入れてください。機械の選び方、Mosquitto、ロボット用のユーザーの作り方は **[Home Assistant の準備](https://atsu3.github.io/himori-saihai/docs/setup.html)** にあります。

### 2. Tailscale でつなぐ

ロボットのラズパイ、HA、スマホの 3 つに [Tailscale](https://tailscale.com/) を入れ、同じアカウントでログインします。ロボットでは次を実行します。

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up --accept-routes --hostname=himori-1
```

この作例では、HA の Tailscale アプリから家のネットワークを見せ(`advertise_routes`)、ロボットは家の中での HA の IP につないでいます。[くわしい設定](https://atsu3.github.io/himori-saihai/docs/setup.html#tailscale)

### 3. ロボットの準備

HIMORI の [ROS 2 の準備](https://atsu3.github.io/himori/docs/ros2.html)が済んでいる Raspberry Pi で実行します。

```bash
sudo apt install python3-paho-mqtt
cd ~/himori_ws/src && git clone https://github.com/ATSU3/himori-saihai.git
cd ~/himori_ws && colcon build --symlink-install --packages-select himori_saihai
cd src/himori-saihai/ros2/himori_saihai/systemd
sudo mkdir -p /etc/himori && sudo install -m 600 himori-saihai.env.example /etc/himori/saihai.env
sudo nano /etc/himori/saihai.env      # HA の IP、ユーザー、パスワード
sudo cp himori-saihai.service /etc/systemd/system/ && sudo systemctl enable --now himori-saihai
```

ロボットと HA の時計がずれていると、指示が「古い」と見なされて動きません。どちらも自動で時刻を合わせる設定にしてください。

Nav2 の `collision_monitor` と一緒に使うときは、service の `saihai_bridge.py` のうしろに `--ros-args -p cmd_topic:=cmd_vel_smoothed` を足します。そうしないと、2 つの指示がぶつかります。

### 4. 画面を入れる

**[HACS](https://www.hacs.xyz/) を使う場合**: HACS > ︙ > カスタムリポジトリ に `https://github.com/ATSU3/himori-saihai` を、種類「ダッシュボード」で足して、ダウンロードします。

**手で入れる場合**: [`dist/himori-saihai.js`](dist/himori-saihai.js) を HA の `/config/www/` に置き(アプリの File editor や Studio Code Server が使えます。`www` を初めて作ったときは HA を再起動)、設定 > ダッシュボード > ︙ > リソース に `/local/himori-saihai.js` を「JavaScript モジュール」で足します。

そのあと新しいダッシュボードを作り、[`homeassistant/dashboard.yaml`](homeassistant/dashboard.yaml) の中身を貼ります。日没に灯りをともす例は [`automations.yaml`](homeassistant/automations.yaml) にあります。

## カードの設定

| 名前 | 中身 |
|---|---|
| `prefix` | 必ず書く。ロボットの `ROBOT_ID`(例 `himori_1`) |
| `title`、`name` | 見出しの文字 |
| `theme` | `hiru`(明るい)か `yoru`(暗い)。書かなければ HA に合わせる |
| `entities` | 項目の名前が違うときの差し替え。例 `stop: button.my_stop` |

2 台目は `ROBOT_ID=himori_2` にして、カードをもう 1 枚足します。

## 検査

```bash
# 画面: 手元で開いて、架空のロボットで試す
python3 -m http.server 8951 --bind 127.0.0.1      # http://127.0.0.1:8951/docs/
# ブリッジ: ROS 2 Jazzy の中で。名前なしで入れる MQTT ブローカーが要る
BROKER=localhost BROKER_PORT=1884 python3 test/bridge_test.py
```

## ライセンス

Apache-2.0。ロボットの部品のデータは、[himori](https://github.com/ATSU3/himori) の CERN-OHL-S-2.0 に従います。
