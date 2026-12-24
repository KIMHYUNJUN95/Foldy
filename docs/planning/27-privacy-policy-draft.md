# 27. 개인정보처리방침 보완 초안 (손님 메시지 AI · 번역 · 접속 기록)

> 상태: **초안(2026-12-24) · 앱에 반영하지 않음.** 회사 · 변호사 확인 뒤 `src/lib/legal-content.ts` 의 세 언어와 `LEGAL_EFFECTIVE_DATE` 를 함께 고친다.
> 기준: 지금 방침(시행 2026-10-23)과 `main` 코드 대조(2026-12-24). 이 문서는 법률 자문이 아니다.
> 관련: [51 §8](../product/51-ai-guest-messaging-product.md) · [50 §5-1](../product/50-pms-productization.md) · [18 스토어 신고](18-store-review-kit.md) · [19 C7](19-open-tasks.md)

## 1. 문안의 범위

- 지금 방침에 없는 손님 메시지 처리, AI 답장 초안 · AI 비서, 번역, 활동 기록, 로그인 보안 확인, 푸시 알림을 더한다.
- 태블릿 체크인 관련 내용은 넣지 않는다 — 개발 중단(2026-12-24). 다시 시작할 때 따로 쓴다.
- 코드 대조 근거와 변호사 · 회사에 물을 목록은 저장소 밖 내부 자료로 따로 둔다.

## 2. 바뀔 문안

지금 문장을 그대로 두는 조항은 적지 않는다. 세 언어는 같은 뜻이어야 한다.

### 2-1. 「2. 수집하는 정보」 — 투숙객 정보 바꾸기 + 활동 기록 · AI 비서 기록 더하기

**ko**
- 투숙객 정보: 소속 조직이 예약 관리 시스템(Beds24)과 연동한 경우, 업무 처리에 필요한 예약 정보(투숙객 이름, 연락처, 숙박 일정, 객실 등), 투숙객과 주고받은 메시지와 사진, 투숙객 리뷰.
- 접속 · 활동 기록: 서비스에서 한 업무 행동과 시각, 바뀐 내용, IP 주소, 기기 · 브라우저 종류. 로그인 보호와 업무 기록 확인에 씁니다.
- AI 비서 기록: AI 비서와 주고받은 질문과 답, 대화 요약.

**ja**
- 宿泊者情報：所属組織が予約管理システム（Beds24）と連携している場合、業務に必要な予約情報（宿泊者氏名、連絡先、宿泊日程、客室など）、宿泊者とやり取りしたメッセージと写真、宿泊者のレビュー。
- アクセス・操作記録：本サービスで行った業務操作とその日時、変更内容、IPアドレス、端末・ブラウザの種類。ログインの保護と業務記録の確認に使用します。
- AIアシスタントの記録：AIアシスタントとやり取りした質問と回答、会話の要約。

**en**
- Guest data: if your organization connects its booking system (Beds24), the reservation details needed for operations (guest name, contact details, stay dates, room, etc.), messages and photos exchanged with guests, and guest reviews.
- Access and activity records: work actions taken in the Service, when they were taken and what changed, IP address, and device / browser type. We use these to protect sign-in and to review work records.
- AI assistant records: questions and answers exchanged with the AI assistant, and conversation summaries.

### 2-2. 「3. 이용 목적」 — 더하기

**ko** — 투숙객 메시지 확인 · 답장 · 번역, AI를 이용한 답장 초안 작성과 업무 정보 찾기

**ja** — 宿泊者メッセージの確認・返信・翻訳、AIを利用した返信文案の作成と業務情報の検索

**en** — Reading, answering and translating guest messages, and using AI to draft replies and find work information

### 2-3. 새 조항 「4-2. 투숙객 메시지와 AI · 번역」

**ko**

소속 조직이 AI 기능을 쓰는 경우, 답장 초안 작성, 비슷한 질문 찾기, 지난 답장 정리, 업무 질문 답변을 위해 필요한 내용을 아래 업체로 보냅니다. 번역은 직원이 번역 기능을 쓰거나 번역이 함께 표시되는 화면을 열 때 보냅니다. 소속 조직의 관리자는 설정에서 해외 처리 동의를 거둘 수 있으며, 거두면 이후 해당 AI 처리와 번역이 멈춥니다.

- Anthropic, PBC(미국): 투숙객 메시지와 답장, 예약 · 객실 안내, 소속 조직이 올린 참고 자료, 직원이 AI에게 한 질문과 답에 필요한 업무 정보. 계약상 AI 학습에 쓰지 않습니다. 보통 30일 안에 삭제됩니다. 다만 이용 정책 위반 가능성으로 표시된 경우 최대 2년, 법령상 보관 의무가 있는 경우 그 기간 동안 보관될 수 있습니다.
- Voyage AI Innovations, Inc.(미국): 비슷한 내용을 찾기 위한 메시지 · 안내 글 · 대화 요약. 학습에 쓰지 않도록 설정했으며, 이 설정에서는 처리 직후 삭제됩니다.
- DeepL SE(독일): 번역할 메시지 · 답장 · 리뷰의 글. 투숙객 메시지에 첨부된 사진은 보내지 않습니다.

답장 초안 작성, 비슷한 질문 찾기, 지난 답장 정리에서는 투숙객이 쓴 글의 이름, 이메일, 전화번호, 예약 번호, 여권 번호, 출입 번호 등을 자동으로 찾아 가린 뒤 보냅니다. 자동 처리이므로 일부가 남을 수 있습니다. 소속 조직이 쓴 안내 글에서는 출입 번호와 와이파이 정보만 가립니다. 번역할 글, 직원이 AI에게 한 질문과 조회 결과, 참고 자료 파일에는 이름 등 개인정보가 포함될 수 있습니다.

한 조직의 메시지와 자료를 다른 조직의 AI 답변에 쓰지 않습니다.

**ja**

所属組織がAI機能を利用する場合、返信文案の作成、類似する質問の検索、過去の返信の整理、業務に関する質問への回答のために、必要な内容を以下の事業者へ送信します。翻訳は、スタッフが翻訳機能を使用したとき、または翻訳を併せて表示する画面を開いたときに送信します。所属組織の管理者は設定から海外での処理への同意を取り消すことができ、取り消した後は該当するAI処理と翻訳が停止します。

- Anthropic, PBC（米国）：宿泊者のメッセージと返信、予約・客室の案内、所属組織が登録した参考資料、スタッフがAIに送った質問と回答に必要な業務情報。契約上、AIの学習には使用されません。通常30日以内に削除されます。ただし、利用ポリシー違反の可能性が検知された場合は最長2年間、法令上の保存義務がある場合はその期間保管されることがあります。
- Voyage AI Innovations, Inc.（米国）：類似する内容を検索するためのメッセージ、案内文、会話の要約。学習に使用されないよう設定しており、この設定では処理後ただちに削除されます。
- DeepL SE（ドイツ）：翻訳するメッセージ、返信、レビューの文章。宿泊者のメッセージに添付された写真は送信しません。

返信文案の作成、類似する質問の検索、過去の返信の整理では、宿泊者が書いた文章に含まれる氏名、メールアドレス、電話番号、予約番号、旅券番号、入室用の暗証番号などを自動で検出し、伏せたうえで送信します。自動処理のため、一部が残る場合があります。所属組織が作成した案内文では、入室用の暗証番号とWi-Fi情報のみを伏せます。翻訳する文章、スタッフがAIに送った質問と照会結果、参考資料のファイルには、氏名などの個人情報が含まれる場合があります。

ある組織のメッセージや資料を、他の組織のAIの回答に使用することはありません。

**en**

If your organization uses AI features, we send the content needed to draft replies, find similar questions, organize past replies and answer work questions to the providers below. Text is sent for translation when staff use the translation feature or open a screen that shows translations. Your organization's admins can withdraw consent to overseas processing in Settings; after that, this AI processing and translation stop.

- Anthropic, PBC (United States): guest messages and replies, reservation and room information, reference material your organization uploads, and the questions staff ask the AI together with the work information needed to answer them. It is contractually prohibited from using this data to train AI. Data is usually deleted within 30 days, but may be kept for up to 2 years if flagged as a possible usage-policy violation, or for as long as the law requires.
- Voyage AI Innovations, Inc. (United States): messages, guidance text and conversation summaries used to find similar content. We have opted out of training; under this setting the data is deleted right after processing.
- DeepL SE (Germany): the text of messages, replies and reviews to be translated. Photos attached to guest messages are not sent.

When drafting replies, finding similar questions and organizing past replies, we automatically detect and mask details in text written by guests, such as names, email addresses, phone numbers, reservation numbers, passport numbers and entry codes before sending. Because this is automatic, some details may remain. In guidance written by your organization, we mask only entry codes and Wi-Fi details. Text to be translated, questions staff ask the AI and the results looked up for them, and reference files may contain personal data such as names.

We do not use one organization's messages or material in AI answers for another organization.

### 2-4. 「5. 외부 처리자와 국외 이전」 — 줄 바꾸기 · 더하기

| 업체 | ko | ja | en |
| --- | --- | --- | --- |
| Beds24(바꿈) | 예약 정보 연동, 투숙객 메시지 주고받기(소속 조직이 연동한 경우) | 予約情報の連携、宿泊者メッセージの送受信（所属組織が連携している場合） | reservation sync and sending / receiving guest messages (if your organization connects it) |
| DeepL(바꿈) | 투숙객 메시지 · 답장 · 리뷰 번역(독일) | 宿泊者メッセージ・返信・レビューの翻訳（ドイツ） | translation of guest messages, replies and reviews (Germany) |
| Anthropic(바꿈) | 신분 확인 서류 사진의 글자 읽기(이용자가 동의한 경우에만), 투숙객 답장 초안과 업무 질문 답변(소속 조직이 AI 기능을 쓰는 경우), 미국 | 本人確認書類の写真の文字読み取り（利用者が同意した場合のみ）、宿泊者への返信文案の作成と業務に関する質問への回答（所属組織がAI機能を利用する場合）、米国 | reading text on identity-document photos (only if you agree); drafting guest replies and answering work questions (if your organization uses AI features); United States |
| Voyage AI(더함) | 비슷한 메시지 · 안내 찾기(소속 조직이 AI 기능을 쓰는 경우, 미국) | 類似するメッセージ・案内の検索（所属組織がAI機能を利用する場合、米国） | finding similar messages and guidance (if your organization uses AI features; United States) |
| Cloudflare(더함) | 로그인 보안 확인 — 자동 접속을 막기 위해 IP 주소와 브라우저 정보를 처리 | ログイン時のセキュリティ認証 — 自動アクセスを防ぐためIPアドレスとブラウザ情報を処理 | sign-in security check — processes IP address and browser information to block automated access |
| 푸시 서버(더함) | Apple · Google 등 브라우저 · 기기 제공사 — 이용자가 알림을 켠 경우 알림 전달 | Apple、Googleなどのブラウザ・端末の提供元 — 利用者が通知を有効にした場合の通知配信 | Apple, Google and other browser / device vendors — delivering notifications if you turn them on |

### 2-5. 「6. 보관과 파기」 — 더하기

**ko**
- 투숙객 메시지는 소속 조직의 업무 기록으로 보관합니다. 현재 자동 삭제 기간은 없으며, 기간을 정하면 이 방침에 적습니다. 투숙객의 열람 · 삭제 요청은 숙박한 시설의 운영 조직이 받습니다.
- 활동 기록은 종류에 따라 1년, 2년 또는 7년(예약 · 근태 · 급여 · 판매 관련 기록) 보관한 뒤 삭제합니다.

**ja**
- 宿泊者のメッセージは、所属組織の業務記録として保管します。現在、自動削除の期間は設けておらず、期間を定めた場合は本ポリシーに記載します。宿泊者からの開示・削除等のご請求は、宿泊した施設の運営組織が受け付けます。
- 操作記録は、種類に応じて1年、2年または7年（予約・勤怠・給与・販売に関する記録）保管した後に削除します。

**en**
- Guest messages are kept as your organization's work records. There is currently no automatic deletion period; if one is set, we will state it here. Guests should send access or deletion requests to the operator of the property where they stayed.
- Activity records are kept for 1, 2 or 7 years depending on the type (7 years for reservation, attendance, payroll and sales records), then deleted.

## 3. 반영할 때 같이 고칠 것

- `src/lib/legal-content.ts` ko · ja · en, 시행일
- 스토어 개인정보 신고: 문서 17 · 18(외부 처리자 · 수집 항목)
- 문서 03 「App Store 준비」 · 결정 기록 01
- 중요한 변경이므로 서비스 안에서 알리기(지금 방침 10조의 약속)

## 4. 업체 조건 출처 (2026-12-24 공식 문서 확인)

- Anthropic: 상업 약관 https://www.anthropic.com/legal/commercial-terms · 보관 https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data
- Voyage: 약관 https://www.voyageai.com/tos · FAQ https://docs.voyageai.com/docs/faq
- DeepL: 개인정보 https://www.deepl.com/en/privacy · 약관 https://www.deepl.com/en/pro-license
- Cloudflare Turnstile: https://www.cloudflare.com/turnstile-privacy-policy/
