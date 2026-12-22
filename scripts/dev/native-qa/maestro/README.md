# 손님 답장 반복 검사

한국어, 화면 폭 600px 미만, 빌드 7 이상의 NativeReply가 있는 **테스트 전용 기기**에서만 실행한다. 로그인과 실제 대화는 필요 없다. 마커와 빈 답장 버튼을 확인한 뒤 입력, 돌아가기, 초안 복원, 비우기를 세 번 반복한다. 보내기는 누르지 않는다. 화면 키보드 자체의 높이와 프레임은 별도로 확인한다.

## 가짜 대화 준비

일회용 작업 트리 루트에서 의존성 설치 후 실행한다. Vite가 실제 Composer와 스타일을 한 파일에 담는다. 대화 데이터는 가짜이며 전송 함수는 오류로 처리하고 네트워크 요청을 차단한다.

```sh
site=$(mktemp -d)/site
node scripts/dev/native-qa/maestro/fixture.mjs "$site"
python3 -m http.server 39687 --bind 127.0.0.1 --directory "$site"
```

다른 터미널에서 아래 공통 변수를 설정한 뒤 한 플랫폼을 선택한다. 로컬 주소를 넣은 앱은 배포하지 않는다. 검사 후 서버를 종료하고 작업 트리의 로컬 앱 설정을 배포에 재사용하지 않는다.

```sh
export CAP_SERVER_URL=http://127.0.0.1:39687/mobile/messages/local/
flow=scripts/dev/native-qa/maestro/guest-reply.yaml
work=$(mktemp -d)
```

## iOS 시뮬레이터

`DEVICE`에 부팅된 전용 시뮬레이터 UDID를 지정한다. Xcode에서 시뮬레이터 화면 키보드를 켠다.

```sh
npx cap sync ios
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug -destination "platform=iOS Simulator,id=$DEVICE" -derivedDataPath "$work/ios" build
xcrun simctl install "$DEVICE" "$work/ios/Build/Products/Debug-iphonesimulator/App.app"
xcrun simctl launch --terminate-running-process "$DEVICE" com.harutokyo.foldy
maestro --device "$DEVICE" test "$flow"
```

## Android 디버그

`DEVICE`에 전용 기기 일련번호를 지정한다. 디버그 앱은 고정된 127.0.0.1의 3000번 포트에서 시작하므로 호스트의 39687번 포트로 연결한다. 디버그 앱 식별자에만 붙는 접미사를 임시 파일에서 반영한다.

```sh
unset CAP_SERVER_URL
npx cap sync android
(cd android && ./gradlew assembleDebug)
adb -s "$DEVICE" reverse tcp:3000 tcp:39687
adb -s "$DEVICE" install -r android/app/build/outputs/apk/debug/app-debug.apk
adb -s "$DEVICE" shell am start -n com.harutokyo.foldy.debug/com.harutokyo.foldy.MainActivity
sed '1s/foldy$/foldy.debug/' "$flow" > "$work/android.yaml"
maestro --device "$DEVICE" test "$work/android.yaml"
adb -s "$DEVICE" reverse --remove tcp:3000
```

`FOLDY-QA-LOCAL`이 화면에 없거나 기존 초안이 보이면 검사를 중지하고 전용 앱과 로컬 주소를 다시 확인한다. 초기화를 위해 운영 앱 데이터를 삭제하지 않는다.
