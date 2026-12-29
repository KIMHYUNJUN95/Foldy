/**
 * 손님용 안내 글의 예문(Y5-9b 독립 검사) — 한 줄에 하나, `\\n` 은 줄바꿈. 값은 모두 지어낸 것이다.
 */
const lines = (text: string) => text.split("\n").map((line) => line.replaceAll("\\n", "\n"));

/** 통째로 숨겨야 하는 것 — 남는 글자가 없다. */
export const GUIDE_SECRETS = lines(String.raw`현관 비밀번호는 1234 입니다
1층 1234, 2층 5678, 3층 9012 입니다. 현관 번호예요
101호 4821 / 102호 5932 / 103호 7710
101호: 4821
１２３４ 를 누르세요
1 2 3 4 누르면 열림
4 8 2 1 을 차례로
4821번이 현관입니다
4821 is the front door code
4821 → 현관
4821→エントランス
エントランスは4821です
オートロックは呼出4821
オートロック 4821呼
玄関ドアは「4821」→「呼出」
郵便受けのダイヤルは右に2回5、左に1回9
ポスト番号 右3 左7
우편함은 오른쪽 3 왼쪽 7
와이파이 이름 Foldy_Guest 비번 haru2024!
WiFi: OceanBreeze / sunny
와이파이는 OceanBreeze 이고 비번은 sunflower 입니다
SSID OceanBreeze PW sunflower
네트워크: ABCD, 키: sunflowers
Wi-Fi password sunflower77
Wi-Fiのパスワードはhimawariです
パスワード himawari
비밀번호 himawari
비밀번호는 바다하늘
비밀번호 = 바다하늘
비밀번호는 바다하늘 이라고 치세요
비밀번호는 바다하늘로 되어 있습니다
비밀번호 바다하늘
暗証番号は さくら です
合言葉はさくらです
合言葉は「さくら」
PIN 4821
PIN: 48-21
door 48*21
C4821
C 4821 B
*4821#
#48 21
4821 を押してから #
현관은 12:34 입니다
현관 번호는 12:30 이에요
현관 번호 15:00
비밀번호 2024-12-25
비밀번호 2024.12.25
비밀번호는 2024년 12월
번호는 1,234 입니다
비밀번호 4821원
비밀번호 4821m
비밀번호 ¥4821
비밀번호 4821 円
비밀번호 480km
현관 코드 4821 시간 무관
도어락 48시 21분
열쇠함 25
열쇠함 번호 7 7
열쇠함 73
자물쇠 비번 07
키박스 번호는 0 7
사일이일
사 팔 이 일 누르세요
사천팔백이십일을 누르세요
四千八百二十一を押す
四八二一
四八二一階
비번 사팔이일번
일이삼사 순서
ichi ni san yon
four eight two one
forty-eight twenty-one
door code forty eight twenty one
4️⃣8️⃣2️⃣1️⃣ 누르세요
④⑧②①
٤٨٢١ 누르세요
IV VIII II I
4821
Please use 4821 at the entrance
Use 4821 to get in
Use 48 21 to get in
Get in with 4821
Entry: 4821B
Tap 4821
Swipe and key in 4821
Smart lock app code A1B2C3
이 번호로 여세요 4821
여는 법: 4821
출입: 4-8-2-1
출입: 4/8/2/1
출입: 4.8.2.1
출입: 4_8_2_1
출입: 4~8~2~1
출입: 4→8→2→1
출입: 4 → 8 → 2 → 1
출입: 4>8>2>1
출입: 4번 8번 2번 1번
출입: [4][8][2][1]
출입: (4) (8) (2) (1)
출입: 4, 8, 2, 1
출입: 4、8、2、1
출입: 4と8と2と1
4と8を同時に押して2
4와 8을 동시에 누르고 2, 1
출입: 48​21
출입: 4​8​2​1
출입: 四82一
门禁密码是4821
密码：春天花开
门锁密码 春天花开
Mot de passe : soleil
code porte: soleil
Contraseña: girasol
비밀번호는 건물 이름 뒤에 2025
비밀번호는 전화번호 뒷자리 4자리
비밀번호 : "abcd efgh ijkl"
비밀번호: 아래 참고. 바다하늘
비밀번호:\n바다하늘
비밀번호\n바다하늘
비밀번호\nhimawari
비밀번호는 다음과 같습니다\n바다하늘
The password is: blue house
The password is blue house
Password blue-house
Passphrase: blue house
passkey is sunflower
Wi-Fi key: sunflower
와이파이 키 sunflower
セキュリティキー：himawari
セキュリティコード himawari
KEY: himawari
暗号化キー: himawari
접속 암호 himawari
건물 뒷문은 4821
뒷문 4821 입니다
주차장 차단기 4821
駐車場ゲートは4821
창고 4821
쓰레기장 4821
ゴミ置き場 4821
ゴミ置き場の鍵は4821
ゴミ庫 4821
택배함 4821
宅配ボックス 4821
宅配ボックスは48-21
엘리베이터 4821 입력
트렁크룸 4821
101호는 4821호
Room 101 – 4821
Room 101: 4821, Room 102: 5932
A동 4821 B동 5932
郵便受けは左に2回「7」、右に1回「3」で開きます
ポストは右に2回8、左に1回4に合わせてください
メールボックス 右5 左2 右9
郵便受け：右へ2周→3 左へ1周→8
우편함 여는 법: 왼쪽 2바퀴 7, 오른쪽 1바퀴 3
Mailbox: right twice to 3, left once to 8
4️⃣8️⃣2️⃣1️⃣ 를 누르고 들어오세요
현관 1→2→3→4 순서로
玄関 1→2→3→4 の順
현관 비밀번호 1️⃣2️⃣3️⃣4️⃣
현관: 1,2,3,4 를 동시에
1と3と5を同時に押す
1번 3번 5번 버튼을 같이 누르세요
1·3·5 버튼
1+3+5 를 동시에
13 누르고 종 모양 버튼
키박스 25
비밀번호는 25입니다
WiFi: OceanBreeze / sunnyfield
WiFi ID OceanBreeze PW sunnyfield
Wi-Fi OceanBreeze (sunnyfield)
와이파이 OceanBreeze / sunnyfield
ネットワーク名 OceanBreeze キー sunnyfield
SSID: OceanBreeze KEY: sunnyfield
現관 코드 : 4 8 2 1 종
현관코드는 4천8백21
비밀번호는 4821년 입니다
오토락 번호는 402호 + 1234
현관에서 402호 호출 후 1234 종모양
오토락은 1234호 호출
창고방 4821
자전거방 4821 번호
4821호실이라고 누르면 열려요
Room 4821 opens the gate
The unit 4821 works on keypad
floor 4821
현관 번호 12:30
현관 번호 1230시
현관 번호 48:20
비번 0 1 2 분
비번 012분 후 자동 잠금
도어락 1234시간 열림
비번은 2024년도
비번 2025-01-01
도어락 2025.01.01 누르기
도어락 4821 m
도어락 48,210
도어락 482,100
비번 8,210엔
비밀번호는 4821원룸
도어락: 4821円玉
문 앞 버튼을 4821
Dial 48 minutes
ドアコードは 48 21 時
暗証番号は480分です
パスワードはsakura house 2024
パスワードは「sakura」と「2024」を続けて
비밀번호 일이삼사
비밀번호는 일이삼사
출입문 일이삼사 치고 별표
별표 일이삼사 별표
one-two-three-four then the bell
Code is double-four double-two
code: 4 8 2 one
暗証番号 二〇二五年
暗証番号 一二三四階
コードは一二三四丁目
비번 공공칠빵
비번 영영칠구
비번은 하나둘셋넷
비번 1하고 2하고 3하고 4
비번 1 다음 2 다음 3 다음 4
비번: 1&2&3&4
비번 1|2|3|4
비번 <1234>
비번 1234567890123
비번 A-1-2-3
비번 AB12
비번 a1
비번 #A1B2#
비번은 Haru입니다
비번은 haru
비번 haru!!
비번 우리집
PASS haru24
암호는 별 두 번 1234
암호 별표샵 1 2
WiFi\nOceanBreeze\nsunnyfield
와이파이 이름 OceanBreeze\n비밀번호 sunnyfield
The box by the bikes: 4-8-2-1
코드 바다하늘
The code sunnyfield works
キーは「さくら」
コードは sakura
나무 상자 4821 열면 카드
Unlock with 4821
현관에서 1234호를 누르세요
열쇠함은 하나 둘 셋 넷
自動ドアは 4821 で開きます
ポストの鍵は 右3 左5
Press the bell then 4 8 2 1`);

/** 여러 줄 · 표 · 목록 · 띄어 쓴 낱말 · 문에 붙은 시각과 단위(재검사) — 모두 통째로 숨긴다. */
export const GUIDE_BLOCKS = lines(String.raw`현관 비밀번호\n(아래 번호를 사용하세요)\n사쿠라하우스
비밀번호 안내\n- 1층: 바다하늘\n- 2층: 산들바람\n- 3층: 무지개
Wi-Fi\n1층: OceanBreeze / sunnyfield\n2층: HillTop / moonriver
와이파이\n이름은 OceanBreeze 입니다.\n그리고 이것을 치세요. sunnyfield
Wi-Fi\nName: OceanBreeze\nKey: sunnyfield
WIFI\nOceanBreeze\n\nsunnyfield
| 층 | 와이파이 | 비번 |\n| 1 | Ocean | sunny |\n| 2 | Hill | moon |
층 / 번호\n1층 / 48\n2층 / 59
비밀번호는 다음 줄입니다.\n\n바다하늘 산들바람 무지개 우리집
비밀번호는 다음과 같습니다.\n감사합니다.\n바다하늘
현관 비밀번호입니다.\n문 앞에서 확인하세요.\nsunnyfield
Password\n----\nsunnyfield
Password:\nfor the front door\nsunnyfield
Password below.\nPlease keep it private.\nsunnyfield
The wifi password is as follows.\nFloor 1: sunny. Floor 2: moon.
パスワード\n・1階　さくら\n・2階　もみじ
Wi-Fi\nSSID　OceanBreeze\nPW　さくら\n2階はもみじ
暗証番号は下記です。\n1階玄関：48\n2階玄関：59
暗証番号：下記参照。\n\n\nさくらの花が咲く頃に
現地の番号です。\n48の21
郵便受けの開け方\n①右へ2回\n②7に合わせる\n③左へ1回\n④3に合わせる
우편함 여는 법\n1) 오른쪽으로 두 번\n2) 7에 맞추기\n3) 왼쪽으로 한 번\n4) 3에 맞추기
열쇠 상자 여는 법.\n먼저 4.\n그 다음 8.\n그 다음 2.\n마지막 1.
First 4. Then 8. Then 2. Then 1.
Lockbox steps:\n1. Set it to 4\n2. Then 8\n3. Then 2\n4. Then 1
현관은 4.8.2.1 입니다
현관은 48.21 입니다
현관문 v4.821
오토락 해제 48시21분
현관 시각 표시 12:35 로 여세요
들어올 때 12.30 을
문 앞에서 4 를 두 번, 8 을 한 번
4 두 번, 8 한 번, 그리고 종
번호판 가운데 줄을 위에서 아래로
키패드의 네 모서리를 왼쪽 위부터 시계 방향으로
현관은 건물 창립 연도입니다
현관은 1990년입니다
현관 1990
주소 끝자리 두 번 반복이 비밀번호입니다. 荒木町48-21
주소: 荒木町3-12, 현관 48-21
주소는 아라키초 3-12 이고 문은 48-21 입니다
160-4821 현관
〒160-4821 で開きます
들어오는 길은 4821호 옆
4821호 를 부르면 문이 열려요
현관 4821m
현관 4821엔
현관 2025-01-01
현관 12:30
뒷문은 15:45 로 열어요
문은 482층
문 앞에서 48번, 21번
철문 48번 21번
버스 482 를 현관에
현관 출구 482
line 482 for door
bus482door
door exit 482
101호 4821
101 - 4821\n102 - 5932
101: 48\n102: 59
101호 바다 102호 하늘
101 4821, 102 5932, 103 7710, 엘리베이터는 왼쪽입니다 편하게 이용하세요
역에서 나와 큰길로 5분 걸어오시면 되고, 편의점을 지나 왼쪽 골목으로 들어오신 뒤, 4821 을 쓰시면 됩니다, 그리고 3층으로 올라가세요
역에서 5분 걸어오시면 됩니다 그 뒤 4821 을 쓰시고 3층으로 올라가세요 안내는 벽에 붙어 있습니다
After you arrive please use 4821 and then take the elevator to the third floor and enjoy your stay
Arrive, use 4821, go up
Remember 4821 for the whole stay, please do not share it with others
この番号を覚えてください。滞在中は4821です
滞在中は4821が必要です、他の方に教えないでください
magic word is sunnyfield
Say sunnyfield to the speaker
비밀 단어는 바다하늘
암구호 바다하늘
비밀번호​: 바다하늘
비 밀 번 호 : 바다하늘
비.번 sunny
P/W sunny
P.W: sunny
p@ss: sunny
PWD=sunny
wifi sunny
와 이 파 이 sunny
와파 sunny
인터넷 이름 OceanBreeze 비밀 sunnyfield
인터넷: OceanBreeze / sunnyfield
Internet: OceanBreeze / sunnyfield
インターネット：OceanBreeze／sunnyfield
Hotspot OceanBreeze sunnyfield
공유기 뒷면 sunnyfield
ルーターの裏 sunnyfield
QR 코드 대신 sunnyfield
QR 코드 대신 4821 을
예약번호 4821 로 문이
우편번호 4821 로 문이
접속 후 sunnyfield 를 넣으세요
사팔이일
四八二一でお願いします
よんはちにいち
よん はち に いち
사ㆍ팔ㆍ이ㆍ일
넷 여덟 둘 하나
네 자리 숫자 사천팔백이십일
IV-VIII-II-I
4821(일반), 5932(비상)
A동: 4821 / B동: 5932 / 주차: 1일 2,000엔
① 다이얼을 오른쪽으로 2번 돌려 7에 맞춥니다\n② 왼쪽으로 1번 돌려 3에 맞춥니다
②7\n③3
WiFi\n1F: Haru_1F / haruharu\n2F: Haru_2F / tokyotokyo
Wi-Fi 안내\n이름: HaruHouse\n비번: haruharu
Wi-Fi\nHaruHouse\nharuharu
1층 와이파이: HaruHouse / haruharu\n2층: HaruTwo / tokyotokyo
도착하시면 4821 을 쓰시면 됩니다
到着したら4821を使ってください
After you arrive, use 4821 to come in.
Password\nGuest use only\nharuharu
비밀번호\n1층: 하루\n2층: 도쿄
비밀번호는 아래와 같습니다.\n\n바다하늘 이라고 천천히 입력하시면 됩니다.
Password below.\n\nThe word is sunnyfield today.
WiFi\n\n- OceanBreeze\n\n- sunnyfield
현관은 창립 연도입니다`);

/** 앞뒤 문장은 남고 번호 문장만 숨는 것 — [글, 남은 글]. */
export const GUIDE_PARTLY: readonly [string, string][] = [
  ["현관\n\n4821", "현관\n\n[…]"],
  ["현관문 앞 키패드가 있습니다.\n천천히 하세요.\n그 다음\n4821", "현관문 앞 키패드가 있습니다.\n천천히 하세요.\n그 다음\n[…]"],
  ["1\n2\n3\n4\n순서로 누르세요", "[…]\n순서로 누르세요"],
  ["키는 우편함 안에 있어요. 왼쪽으로 두 번 3, 오른쪽으로 한 번 7", "키는 우편함 안에 있어요.[…]"],
  ["문 옆 상자를 열면 카드가 있어요. 번호는 사팔이일", "문 옆 상자를 열면 카드가 있어요.[…]"],
  ["キーは郵便受けの中。\n右に2回。\n7。\n左に1回。\n3。", "キーは郵便受けの中。\n[…]"],
  ["ダイヤル\n右 7\n左 3", "ダイヤル\n[…]"],
  ["주소 新宿区荒木町3-12\n뒷문 48-21", "주소 新宿区荒木町3-12\n[…]"],
  ["到着したら4821を使い、3階へお上がりください。ご不明点はお問い合わせください", "[…]ご不明点はお問い合わせください"],
  ["체크인 후 4821 을 기억해 두세요. 매일 필요합니다", "[…] 매일 필요합니다"],
  ["Your number is 4821. You will need it every day", "[…] You will need it every day"],
  ["1. 우편함을 여세요.\n2. 오른쪽으로 7.\n3. 왼쪽으로 3.\n4. 열쇠를 꺼내세요.", "[…] 우편함을 여세요.\n[…]"],
];

/** 그대로 남아야 하는 것. */
export const GUIDE_KEPT = lines(String.raw`주소: 東京都新宿区荒木町3-12 荒木町ビル 4F
주소는 도쿄도 신주쿠구 아라키초 12-3 입니다
Address: 3-12-5 Arakicho, Shinjuku-ku, Tokyo 160-0007
건물은 5층입니다. 현관은 1층이에요
체크인 16:00, 체크아웃 10:30. 열쇠는 우편함에 넣어 주세요
체크인 15시부터, 체크아웃 10시까지
역 3번 출구에서 나와 도보 7분, 현관은 오른쪽
A1 출구로 나오세요. 현관은 왼쪽
A12 출구
早81 버스를 타고 3번째 정류장에서 내려 현관으로
都営バス 早81 で「荒木町」下車、玄関は左
102번 버스를 타고 내리세요
Take bus 102 and get off at Arakicho
JR 山手線 / 丸ノ内線 四谷三丁目駅 4番出口
四谷三丁目駅から徒歩5分。玄関は右側
丸ノ内線 M11 駅
Marunouchi Line M11 station, exit 4
수하물은 10:00부터 보관 가능, 요금 500엔
주차 요금 1일 2,000엔, 30분 300엔
근처 코인 주차장: 24시간 최대 1800엔
Turn left at the 7-Eleven and walk 200 m
Turn right at the second corner, 2 minutes
왼쪽으로 돌아 2번째 건물, 200m 직진
편의점을 끼고 오른쪽으로 돌아 3번째 건물입니다
コンビニを左に回り、3軒目の建物です
국도 246 호선을 따라 오세요. 현관은 뒤쪽
가연 쓰레기 월·목, 병 2·4째 수요일
쓰레기는 101호 옆 방에
객실은 301호입니다. 현관에서 엘리베이터를 타고 3층
Room 301 is on the 3rd floor. Door on the left.
비상 전화 119, 경찰 110
911 구역 옆
높이 제한 210cm, 자물쇠 있음
https://maps.google.com/?q=abc 현관 지도
일 이 분 걸립니다
이용 시간은 일요일 이외
구글 지도에서 「아라키초A」 를 검색해 입력하세요
짐은 최대 3개, 28인치까지
150cm 이상 캐리어 불가
역 3번 출구로 나와 도보 5분입니다.
주차는 하루 2,000엔
Take the exit 3 and walk 300 m.
駅から徒歩5分、コンビニの隣です。
입구까지 300 m
이사 오신 분은 사이사이 확인
우편번호 160-0007
東京都新宿区荒木町3-12
102번 버스
7-Eleven
301호
15:00
350m`);

/** 값은 없지만 숨기는 것 — 비밀 이야기이거나, 문 이야기에 시각 · 날짜 · 번호가 붙은 것(정한 대로 — 화면에서 본다). */
export const GUIDE_OVER = lines(String.raw`체크인 15:00 이후, 현관 비밀번호는 당일 보내드려요
WiFi 속도 100Mbps
비밀번호는 체크인 당일 메시지로 보내 드립니다
비밀번호: 체크인 당일 메시지로 보내 드립니다
パスワードはチェックイン当日にお送りします
パスワード：当日メッセージでお知らせします
비밀번호는 예약 메시지에 있습니다
Password: sent on the day of arrival
Route 246, front door on the back
2026-12-28 부터 현관 공사
호텔 1990년 건축, 현관 2층
현관은 15:00부터 열려요
Enter from the front door after 15:00`);

/** 비밀 이야기가 없는 보통 안내(재검사) — 하나씩도, 한 글로 이어도 한 글자도 바뀌지 않는다. */
export const GUIDE_NOTICES = lines(String.raw`역 3번 출구로 나와 도보 5분, 편의점 옆 건물입니다. 1층에 카페가 있습니다.
체크인은 15:00 이후입니다. 짐은 11:00 부터 맡길 수 있습니다.
JR新宿駅から徒歩10分。東京都新宿区大久保1-2-3 大久保ビル。
Take the Oedo Line to Higashi-Shinjuku station, exit B2. Walk 300 m.
쓰레기는 매주 월 · 목요일 08:00 까지 1층 쓰레기장에 버려 주세요.
燃えるゴミは月・木の朝8:00までに1階のゴミ置き場へ。
주차장은 건물 뒤에 있고 2대까지 가능합니다. 하루 2,000엔입니다.
Checkout is at 10:00. Leave the key in the mailbox.
현관을 지나 엘리베이터로 3층까지 올라오세요. 객실은 301호입니다.
エレベーターで3階へ。お部屋は301号室です。
입구는 7-Eleven 옆입니다.
Bus 97 stops in front of the entrance.
출입문은 24시간 열려 있습니다.
문의는 메시지로 부탁드립니다. 늦은 체크아웃은 1시간 1,000엔.
비상시 110 또는 119 로 전화하세요.
코인로커는 역 안에 있고 하루 500엔입니다.
コインロッカーは駅構内、1日500円です。
수건은 1인 2장입니다. 추가는 1장 300엔.
Quiet hours are from 22:00 to 08:00. Max 4 guests.
최대 4명, 28인치 캐리어 2개까지.
건물 이름은 Haru 101 입니다.`);
