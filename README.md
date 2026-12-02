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

### 로컬에서 실행

```bash
python3 -m http.server 8000
```

그다음 `http://localhost:8000/chess/` 열기.

### 고칠 때

`chess/sw.js`의 `VERSION`을 올려야 설치된 앱이 새 파일을 받는다 (인터넷이 연결되어 있으면 자동으로 새 파일을 먼저 받음).

### 사용한 오픈소스

- [chess.js](https://github.com/jhlywa/chess.js) 1.4.0 — BSD-2-Clause (`chess/vendor/chess.js.LICENSE`)
- 말 그림은 직접 그린 SVG (`chess/pieces.js`)
