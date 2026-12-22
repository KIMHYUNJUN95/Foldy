# 직원 앱 진단과 반복 검사

## 1. Sentry 오류 분류

기본값은 꺼짐이다. 앱 안의 웹 화면에서 발생한 오류만 기존 `/api/client-errors`를 통해 분류한다. Swift·Java 프로세스 충돌, 화면 녹화, 자동 성능 추적은 포함하지 않는다. 기존 Vercel 로그의 내용과 보관 기간은 바뀌지 않는다.

- 시험 프로젝트의 Sentry SaaS DSN을 서버 환경 변수 `FOLDY_MOBILE_SENTRY_DSN`에 넣고 해당 환경을 다시 배포한다. 예시는 `https://<공개키>@o123.ingest.us.sentry.io/456`이다. 연결 주소를 지우고 재배포하면 중단된다. 운영 연결 전 데이터 처리 범위와 프로젝트 접근 권한, 보관 기간, 수집 한도를 검토한다.
- 수신 IP가 있어 횟수 제한을 거친 iOS·Android 보고만 전송한다. 요청에서 받은 플랫폼과 빌드 번호는 검증된 기기 신원이 아니다. 고객별 통계나 접근 제어에 사용하지 않는다.
- 서버에서 Sentry SDK로 새 이벤트를 만든다. 오류 유형, 화면 분류, 오류 출처, 플랫폼, 빌드 번호만 선별한다. 원문, 스택, 사용자·회사 정보, 전체 경로, 기기 주소와 요청 헤더는 전달하지 않는다. 같은 분류의 다른 원인이 한 묶음으로 보일 수 있다.
- 전용 시험 프로젝트에만 Node 22.23 이상에서 `node --env-file=.env.local scripts/dev/mobile-sentry-check.mjs --send-test`를 실행한다. iOS 메시지 화면의 가짜 TypeError 한 건을 앱과 같은 전송 함수로 보내며 실제 기기 데이터는 쓰지 않는다. 성공 시 출력된 이벤트 번호를 Sentry에서 조회해 최종 수신과 태그를 확인한다. API의 204는 접수 응답이며 외부 전달을 보장하지 않는다. 전송 실패는 재시도하지 않는다.
- 외부 연결 없는 검사는 `npx vitest run src/lib/__tests__/{mobile-sentry,client-errors-route}.test.ts`로 실행한다.

## 2. 답장 반복 검사

[Maestro 실행 절차](../../scripts/dev/native-qa/maestro/README.md)를 따른다. 실제 손님 대화와 운영 계정은 사용하지 않는다. 테스트 전용 기기와 가짜 대화로 첫 탭, 닫기, 다시 열기와 초안 복원을 확인한다.

## 3. 기기 성능 측정

[Instruments와 Perfetto 실행 절차](../../scripts/dev/native-qa/performance/README.md)를 따른다. 기기, 앱 빌드, 실제 화면 주사율, 절전 상태와 동작 순서를 기록한다. 앱을 처음 열었을 때와 같은 동작을 반복할 때를 구분한다. 120Hz에서 한 프레임은 약 8.33ms, 60Hz에서는 약 16.67ms다. 시뮬레이터 결과로 실기기 성능을 판정하지 않는다. 측정 자료는 저장소에 올리지 않는다.

### Android 답장 입력 변경 확인

같은 메인 루프에서 글자와 조합 범위가 여러 번 바뀌면 마지막 상태만 읽는다. 조합 중에는 보내기를 막고 문자열 복사와 웹 알림을 보류한다. 창을 닫으면 대기 중인 갱신을 취소하고 완료 시점의 본문을 직접 읽는다. `NativeReplyUpdateTest`에서 중복 알림 병합, 다음 입력 처리, 예약 실패와 닫기를 검사한다.

전용 에뮬레이터에서 같은 그래픽 설정과 같은 대화를 사용한다. 각 빌드를 실행하고 초기 화면이 안정되면 `adb -s "$DEVICE" shell dumpsys gfxinfo com.harutokyo.foldy.debug reset`으로 해당 디버그 앱의 측정값만 초기화한다. Maestro 답장 검사 세 번이 끝난 직후 `adb -s "$DEVICE" shell dumpsys gfxinfo com.harutokyo.foldy.debug framestats`로 전체 누적 통계와 최근 프레임 상세를 따로 확인한다. 상세 표본 수는 전체 렌더링 횟수보다 작을 수 있다. 소프트웨어 렌더링 결과로 실기기 개선율을 추정하지 않는다.
