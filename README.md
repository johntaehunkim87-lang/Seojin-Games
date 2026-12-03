# Seojin Games

## ♞ 아빠와 아들 체스 (`chess/`)

갤럭시 탭을 테이블 가운데 가로로 눕혀 두고, 긴 쪽에서 마주 앉아 두는 2인용 체스.

- 판은 고정되어 있고, 각자 앞의 패널(이름·시계·버튼)과 위쪽 사람의 말은 그 사람 쪽을 향해 있음
- 정식 규칙 전체 (캐슬링, 앙파상, 프로모션, 스테일메이트, 3회 반복, 50수, 기물 부족)
- 자리별로 켜고 끄는 초급 도움: 둘 수 있는 칸, 잡힐 위험(!), 안 되는 수 설명, 특수 규칙 설명
- 무르기·무승부는 상대가 허락해야 됨, 기권
- 체스 시계 (자리별로 시간 따로, 추가 시간), 앱을 벗어나면 자동 일시정지
- 이어하기, 전적, 지난 게임 기보 다시보기 (PGN 복사)
- 테마 3가지 (나무 / 모던 / 알록달록), 효과음, 애니메이션
- 인터넷 없이도 동작 (PWA), 화면 꺼짐 방지

### 태블릿에 설치

1. 저장소 **Settings → Pages**에서 Source를 `Deploy from a branch`, 브랜치 `main`, 폴더 `/ (root)`로 저장
2. 태블릿 Chrome/삼성 인터넷에서 `https://johntaehunkim87-lang.github.io/Seojin-Games/chess/` 열기
3. 브라우저 메뉴 → **홈 화면에 추가** (또는 "앱 설치")

### 다른 기기와 두기 (온라인)

1. 두 기기 모두 같은 주소를 연다 (인터넷 연결 필요)
2. 한 기기: 메뉴(☰) → 📡 다른 기기와 두기 → 이 기기에서 둘 사람 고르기 → **방 만들기** → 4자리 번호가 나옴
3. 다른 기기: 메뉴(☰) → 📡 다른 기기와 두기 → **방 참가하기** → 번호 입력
4. 각자 자기 화면에서 자기 말이 아래쪽에 보인다. 연결이 끊기면 자동으로 다시 연결한다
5. 끝낼 때: 메뉴 → 📡 온라인 대국 정보 / 끝내기 (혼자 두던 게임으로 돌아감)

기기끼리 직접 연결(WebRTC)하고, 서로 찾는 데만 PeerJS 무료 공용 서버(0.peerjs.com)를 쓴다.
로컬 시험: `npx peer --port 9000 -H 127.0.0.1` 후 `http://localhost:8000/chess/?peer=127.0.0.1:9000`

### 자동 업데이트

설치한 앱은 켤 때, 다시 화면에 돌아올 때, 켜 둔 동안 10분마다 새 버전을 확인하고, 있으면 스스로 새로고침한다(게임은 저장되어 그대로 이어짐).

### 로컬에서 실행

```bash
python3 -m http.server 8000
```

그다음 `http://localhost:8000/chess/` 열기.

### 고칠 때

`chess/sw.js`의 `VERSION`, `app.js`의 `APP_VERSION`, `index.html`·`app.js`의 `?v=` 숫자를 같이 올린다. `VERSION`이 바뀌어야 설치된 앱이 자동 업데이트된다.

### 사용한 오픈소스

- [chess.js](https://github.com/jhlywa/chess.js) 1.4.0 — BSD-2-Clause (`chess/vendor/chess.js.LICENSE`)
- [PeerJS](https://github.com/peers/peerjs) 1.5.5 — MIT (`chess/vendor/peerjs.LICENSE`)
- 말 그림은 직접 그린 SVG (`chess/pieces.js`)
