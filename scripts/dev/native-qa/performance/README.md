# 직원 앱 프레임 측정

고객 정보가 없는 전용 기기와 가짜 대화만 사용한다. 계정이 있는 개인 기기에서는 실행하지 않는다. Android FrameTimeline은 기기 전체의 프레임과 프로세스 이름이 기록된다. iOS 기록에도 다른 프로세스 정보가 들어갈 수 있다. 출력은 시스템 임시 폴더의 전용 디렉터리에서 로컬로만 분석하고 끝나면 삭제한다.

저장소 루트에서 다음과 같이 실행한다. 앱을 미리 열고 기기와 대상을 직접 지정한다. 기록 시간은 1~60초이며 기본 15초다.

```sh
# iOS 실기기. Xcode에서 개발자 모드와 프로파일링이 허용된 빌드를 사용한다.
xcrun xctrace list devices
xcrun devicectl device info processes --device "$UDID"
# 위 목록에서 Foldy 앱의 프로세스 경로와 PID를 대조한다.
bash scripts/dev/native-qa/performance/frames.sh ios "$UDID" "$PID" 20

# Android 12 이상. 디버그 빌드는 패키지 이름 끝에 .debug를 붙인다.
export ADB="$HOME/Library/Android/sdk/platform-tools/adb"
"$ADB" devices
bash scripts/dev/native-qa/performance/frames.sh android "$SERIAL" com.harutokyo.foldy 20
```

1. 측정 시작을 확인한 뒤 빈 답장칸 열기 → 입력 → 닫기 → 다시 열기를 반복한다. 전송하지 않는다. 앱 첫 실행과 이후 실행을 별도로 측정하고, 같은 기기와 화면에서 각각 3회 반복한다.
2. iOS는 Instruments에서 app.trace를 열고 Animation Hitches의 지연 구간과 길이를 확인한다. Android는 로컬 Perfetto 뷰어에서 app.perfetto-trace를 열고 Foldy 프로세스의 FrameTimeline에서 Expected와 Actual, Jank 유형을 비교한다. 시스템 키보드는 앱과 다른 프로세스일 수 있다.
3. 기기, OS, 앱 빌드, 실제 주사율, 동작, 지연 프레임 수와 최장 지연을 기록한다. 120Hz는 약 8.33ms, 60Hz는 약 16.67ms다. 가변 주사율은 해당 구간의 실제 프레임 예산을 따른다. 기록 파일 생성만으로 성능을 판정하지 않는다. 빈 트랙과 시뮬레이터 결과로 실기기 성능을 판단하지 않는다.

iOS 시뮬레이터에서 Animation Hitches가 지원되지 않으면 `bash scripts/dev/native-qa/performance/frames.sh ios-cpu "$UDID" "$PID" 15`로 Time Profiler만 실행할 수 있다. CPU 호출 표본은 지연 원인 조사에 쓰고, 실제 프레임 지연과 주사율은 실기기에서 별도로 측정한다.

Android의 before.txt와 after.txt는 앱의 누적 gfxinfo 수치다. Stats since 값이 같고 전체 프레임 수가 증가했을 때만 지연 프레임 수의 차이를 전체 프레임 수의 차이로 나눈다. 백분위 수치는 누적값이라 두 값을 빼지 않는다. 앱을 다시 시작하거나 표본이 없으면 다시 측정한다.

기기 번호로 연결할 때 실행 중인 앱의 PID를 찾지 못하면 `xcrun xctrace list devices`에 표시된 기기 이름을 확인한다. 이름에 공백이 없으면 `FOLDY_IOS_DEVICE_NAME=iPhone bash scripts/dev/native-qa/performance/frames.sh ios "$UDID" "$PID" 60`처럼 실행할 수 있다. 이름이 하나의 기기 번호와 일치할 때만 허용한다. 시작 로그에서 Foldy와 PID를 확인한 뒤 동작을 시작한다.
