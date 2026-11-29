# Daily Talent (일일 달란트)

아이가 매일 할일을 스스로 체크하고 달란트(포인트)를 모으는 서버리스 PWA입니다.
부모는 앱 설치 없이 **Google 스프레드시트**로 관리하고, 읽기 전용 통계 페이지에서 추이를 확인합니다.

> 전체 요구사항은 [`daily-talent-SRS.md`](./daily-talent-SRS.md) 참고.

## 아키텍처

```
GitHub Pages (정적)                 Apps Script Web App          Google
  /            아이 PWA   ──POST──▶   doPost 라우터      ──▶     Spreadsheet
  /admin/      통계(읽기전용)          LockService / Cache        Drive (낙서/백업)
```

- 서버 없음: GitHub Pages + Google Apps Script + Sheets
- 자격증명은 Google 인프라 밖으로 나가지 않음 (Web App "소유자 실행")
- 잔액은 저장하지 않고 `달란트원장` 합계로만 산출

## 저장소 구조

```
index.html              아이 PWA 셸
config.js               ★ 배포 후 수정 (Web App URL + 시크릿)
manifest.webmanifest    PWA 매니페스트
sw.js                   Service Worker (앱 셸만 캐싱, /admin/ 제외)
css/  theme.css         6색 테마 × 라이트/다크/시스템
      app.css           아이 앱 레이아웃
js/   i18n.js           런타임 번역 로더
      theme.js          테마/모드 전환
      api.js            단일 엔드포인트 클라이언트
      whiteboard.js     화이트보드(캔버스)
      app.js            아이 앱 컨트롤러
i18n/ ko.json en.json   번역 리소스
icons/                  PWA 아이콘 (svg + png)
admin/ index.html admin.css admin.js   부모용 통계(독립 번들)
apps-script/            Google Apps Script 백엔드(.gs)
```

## 배포 방법

### 1) 스프레드시트 + Apps Script

1. 개인 **Gmail 계정**(Workspace 아님, C-02)으로 새 Google 스프레드시트를 만듭니다.
2. 확장 프로그램 → **Apps Script**를 엽니다.
3. `apps-script/` 안의 모든 `.gs` 파일 내용을 각각 같은 이름의 스크립트 파일로 붙여넣습니다.
   `appsscript.json`은 프로젝트 설정 → "매니페스트 파일 표시"를 켜고 내용을 교체합니다.
4. 프로젝트 설정 → **스크립트 속성**에 다음을 추가합니다.
   - `SPREADSHEET_ID` : 스프레드시트 URL의 `/d/…/edit` 사이 ID
   - `SHARED_SECRET`  : 임의의 긴 문자열 (예: UUID)
5. 편집기에서 `setupSheets` 함수를 한 번 실행합니다. (권한 승인 필요)
   → 모든 시트와 헤더, 기본 설정, 샘플 할일/상품이 생성됩니다.
6. `installTriggers` 함수를 실행합니다.
   → 매일 04:00 생성 / 04:05 마감·연속달성 / 매월 1일 백업 / 부모 편집 트리거가 등록됩니다.

### 2) Web App 배포

1. 배포 → **새 배포** → 유형: **웹 앱**
2. 설명 입력, **실행 계정: 나(소유자)**, **액세스 권한: 모든 사용자**
3. 배포 후 나오는 `…/exec` **URL을 복사**합니다.
4. 이후 코드를 고칠 때는 **배포 관리 → 편집 → 새 버전**으로 갱신하면 URL이 고정됩니다 (C-03, NFR-504).

### 3) 프론트엔드 설정

`config.js`를 열어 두 값을 채웁니다.

```js
window.DT_CONFIG = {
  apiUrl: 'https://script.google.com/macros/s/…/exec',
  secret: '스크립트 속성 SHARED_SECRET 과 동일한 값'
};
```

### 4) GitHub Pages

1. 저장소를 **private**로 유지합니다 (NFR-404). GitHub Pages는 공개됩니다.
2. Settings → Pages → Source: `main` 브랜치 / 루트(`/`).
3. 몇 분 뒤 다음 주소로 접속합니다.
   - 아이 앱:  `https://<user>.github.io/daily_talent/`
   - 통계:     `https://<user>.github.io/daily_talent/admin/`

## 부모 사용법 (스프레드시트)

| 하고 싶은 것 | 방법 |
|---|---|
| 할일 추가/수정 | `할일템플릿` 시트에 행 추가 (요일규칙 예: `12345` = 월~금) |
| 상품 추가 | `상점` 시트에 행 추가 (재고 `-1` = 무제한) |
| 구매 취소·환급 | `구매내역`의 `상태`를 `취소`로 변경 → 원장에 환급 자동 추가 |
| 예외 승인 | `예외요청`의 `상태`를 `승인`으로 변경 → 그 날짜 할일이 `예외` 처리 |
| 일기/소설 답글 | `일기` 시트의 `부모답글`, `소설`의 `부모감상평`, `소설회차`의 `부모답글`에 코멘트 입력 |
| 달란트 규칙·상한 변경 | `설정` 시트 값 수정 |
| 아이 이름 | `설정`의 `아이이름` |

## 밸런스 주의

독서 100자당 10달란트는 일반 할일이 1달란트일 때 격차가 큽니다(C-07). 권장:
일반 할일 5~10, 숙제 10~15, 독서 일일 상한 30. 모두 `설정`에서 조정하고 2주 관찰 후 재조정하세요.

## 보안 참고

- v1은 인증이 없습니다. Web App URL + 시크릿이 사실상 공유 비밀입니다 (AD-02).
- 범용 시트 조회 API가 없고, 모든 요청은 `이벤트로그`에 기록됩니다.
- 통계 페이지는 집계 결과만 받으며 어떤 쓰기도 하지 않습니다.

## 로컬 미리보기

정적 파일이라 아무 정적 서버로 열면 됩니다(데이터는 배포된 Web App 필요).

```bash
python3 -m http.server 8080
# http://localhost:8080/  및  /admin/
```
