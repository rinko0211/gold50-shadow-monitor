# Forward観測基盤 信頼性監査・実装記録（2026-12-21）

本書は2026-12-18市場日までの証拠に基づく。時刻はUTC（JSTは+9時間）。技術的修正と20営業日の実運用確認を分ける。過去の欠測を修復済みとは扱わない。

## 1. 確認した基準

- TQQQ main: e435227bf2e65f1254bedea4efbf486374e7d6b9。正本の実行データはops-state。保護ruleset 24335859はPR、P1cチェック、最新mainとの一致、線形履歴を要求し、bypassなし。
- Gold50監査開始main: 6845251aa0978768d936d1999dac7ae6d918d34e。配分42日、価格36日、価格4区間。配分の観測区間は5区間。
- Gold PR9 (3381b5318374aa445144bd5129f65e9eda499d1a) は実装済み。PR8は未マージでPR9と重複。TQQQ未マージPR1は旧Audit5の制御用で今回と独立。
- TQQQ凍結5系列とPhase5凍結3系列、Gold50の計9系列を維持。Nativeは既存Phase5定義を使い、戦略登録は変更しない。

## 2. 欠測日別の事実と分類

|市場日|対象|確認済みの事実|分類|確定しない部分|
|---|---|---|---|---|
|2026-09-23|TQQQ系5＋Phase5系3|共通公式データ日が9/22に留まり、9/25 17:45Zに9/24へ進んだ。9/23のLIVEシグナルは履歴にない。複数回のActions起動は確認。|追加検証が必要|銘柄別公開の実時刻が不明。外部遅延は確認できるが、期間全体で不可避だったとは断定しない。|
|2026-11-13|Gold50配分|上流11/14 02:35:09Z生成・02:35:51Z永続化。Gold 11/14 10:51ZにSOURCE_OR_PROVIDER_UNAVAILABLE。次寄り付き11/16 14:30Z。|追加検証が必要|旧エラーは取得先・HTTP原因を保存していない。単発障害の再試行と通知で改善可能だが当時の再試行成功は証明できない。|
|2026-11-17|Gold50配分|上流11/18 03:46:22Z生成・03:47:17Z永続化。Goldは11/17 23:05Zに前日ソースのORIGINAL_SOURCE_REVISED、11/18 12:09ZにSOURCE_OR_PROVIDER_UNAVAILABLE。次寄り付き11/18 14:30Z。|追加検証が必要|旧重複拒否はPR9で改善済み。期限内に上流あり。旧ネットワーク障害の継続時間は不明。|
|2026-11-27|TQQQ系5＋Phase5系3＋Gold50配分|短縮取引18:00Z終了。11/28 20:44Zまで公式共通日11/25のPROVIDER_PENDING。Goldは11/27 23:40Zに前日ソースのORIGINAL_SOURCE_REVISED。11/27の独立シグナルはなく、次の共通日11/30に飛んだ。|追加検証が必要|短縮取引の旧Daily判定は16:15ETまで保守的。全期間で本当に提供不能だったか、次寄り付き11/30 14:30Zまでの原始応答は不十分。|
|2026-11-30|Gold50配分|上流12/1 11:03:05Z生成・11:04:13Z永続化。Gold直前11/28 22:12Z、次回12/1 21:52Z SOURCE_STALE。次寄り付き12/1 14:30Zまでの受信機会を失った。|技術的に防止可能|上流は期限内に永続化済み。独立起動と永続化通知による受信機会の確保が必要。外部サービス全停止時の成功保証はない。|
|2026-12-01|Gold50配分|上流12/2 04:52:15Z生成・04:53:16Z永続化。Gold次回は12/3 02:59Z UPSTREAM_STATE_NOT_READY。次寄り付き12/2 14:30Z。|技術的に防止可能|上流の有効期間内にGoldの起動がない。日付アーカイブは証拠を保全するが、失った寄り付きは復元しない。|
|2026-12-02|Gold50配分|Gold 12/3 02:59Zは新シグナル公開前でUPSTREAM_STATE_NOT_READY。上流04:10:27Z生成・04:11:25Z永続化。Gold次回は12/4 04:44Z。次寄り付き12/3 14:30Z。|技術的に防止可能|公開後の再起動とイベント通知がない。単なるcron追加には依存しない。|
|2026-12-14|Gold50配分|12/14 21:00Z終了〜12/15 14:30Z寄り付きにDaily実行なし。最初12/15 16:08Z Nasdaq timeout、20:42:00Zに14日分生成・20:43:09Z永続化、執行指定16日。Gold15:38Zは403、23:43ZはGITHUB_MARKET_DATE_PENDING。|技術的に防止可能（起動経路）／再試行成功は追加検証|上流自体が本来の15日寄り付きを逸失。生成が15日終値まで約18分という下流窓の短さだけが原因ではない。403のレート制限/権限原因は旧ヘッダー未記録で不明。|
|2026-12-14|UPROのみ|12/15 16:15Z実行のUPROはHTTP本文がHTMLでJSON解析失敗。SSO/QLDは14日分を記録。UPRO次回12/16 06:31ZはBACKFILLED_NO_SIGNAL。|追加検証が必要|HTMLの一時的応答は再試行可能。期限内の正常応答実在は未証明。部分成功維持と銘柄別再取得を実装。|

「外部要因で不可避」と確定できた日：なし。外部応答の遅延・障害は存在したが、観測間の全期間で取得不能だった証拠はない。旧SOURCE_OR_PROVIDER_UNAVAILABLEと403の詳細原因は証拠不足。推測でレート制限と断定しない。

価格台帳の欠測は配分欠測とは別集計する。Gold50は価格評価開始日が10/14なので10/12–13は欠測ではない。前日配分が必要なため、配分欠測の翌日にも価格欠測が波及する。12/14・15の価格欠測後、16日はGAP_RESET。既存のすべてのGAP_RESET / UNOBSERVED_GAPを保全する。

## 3. 設計上の問題と修正

|問題|対策|効果・コスト|追加リスク・権限|戦略への影響|
|---|---|---|---|---|
|単発HTTP障害・HTML/不正JSON|両repoのresilient-http。408/425/429/5xx、接続/本文タイムアウト、HTML、空本文、不正JSONに最大3回、指数バックオフ＋ジッター。Retry-After/primary reset尊重、60秒を超す指定は次回実行へ延期|一時障害を銘柄単位に吸収、API呼出し増|恒久403は再試行しない。本文・URL・例外原文を診断へ保存しない|なし|
|200で未公開/銘柄別遅延|Nasdaq/Cboeの未公開・短い履歴・古いシリーズだけ15秒間隔で再取得、最大3回。Goldは既存の空配列/古いGLDポーリングを維持|正常銘柄はメモリに保持|不正バーの検証を緩めない|なし|
|未認証GitHub参照|公開git ls-remoteを先行、失敗時にread-only github.tokenでREST。raw取得は認証を転送しない|REST共有IPレート制限依存を軽減|GitHub自体の停止は共通依存|なし|
|最新スナップショットしかない|ops-stateに日付別first-capture archiveとハッシュ索引を今後のみ作成。Goldは同一不変SHA内のarchive pairを検証|翌日の上書きで証拠が消えない|過去を後付けLIVE化しない。実push受理時刻はAPI証明不能なので監査台帳で未検証と明示|なし|
|永続化と下流受信が非同期|Daily persist成功後にSHA/市場日付きrepository_dispatch。Goldはpayloadを権限/価格の根拠にせずcanonical ops-stateを再取得。通常台帳と遅延監査台帳をACKとして照合し、watchdogから再通知|イベント重複/消失はarchive＋冪等な日付/ハッシュreceiptで回復|追加secret GOLD50_DISPATCH_TOKENが必要。未設定は明示的に未構成、pollingは継続|なし|
|受信遅延と生成遅延を混同|ON_TIME、UPSTREAM_GENERATION_LATE、DOWNSTREAM_RECEIPT_LATEを分離。期限後はdelivery-ledgerのみ。取得中の寄り付き跨ぎも再検査|不真正なLIVE・架空執行を防止|旧実push時刻は捏造せずnull/未検証|凍結t+1を保持、遅延執行を許容しない|
|Gold当日配分が価格を阻害|価格評価は最新完了日と前営業日の確定Gold配分を起点に独立実行。当日のTQQQ終値との50bps照合とTiingo両銘柄を維持。前日観測が寄り付き前であることも検証|当日のGLD配分取得失敗等の波及を抑止|当日の上流終値がない場合は停止。未知の配分は持ち越さない|モデル計算/コスト/リセット式は不変|
|同じエラー/重複で監視時刻停止|Gold両statusは毎回更新。attempt/heartbeat/期待日/連続失敗を追加。TQQQ provider-attemptに最終成功と最新試行を分離|重複成功を新規観測と誤認しない|statusコミット増加|なし|
|スケジュール欠落/競合|各repo独立watchdog。期待日の全系列/価格を確認、実行中は重複起動しない、20分cooldown後に固定3種類の観測workflowのみ再起動。Phase5も夜間再取得窓を追加|本体のスケジュールとは別の回復判断|actions:writeのみ追加、contentsはread。GitHub全体のscheduler停止は別サービスの監視が必要|なし|
|短縮取引の過剰な待機|NYSE公式2026–2028の13:00終値＋既存15分graceをDailyに適用。Lifecycle reviewの16:00境界は変更なし|短縮日の正当な確定足を早く受理|公式カレンダーの維持が必要|パラメータや約定モデル不変|
|Gold取得コードに書込みtoken|observeはcontents:read。persist jobだけcontents:write、候補ハッシュ、main CAS、台帳byte-prefixを検証|最小権限と競合時fail-closed|CAS失敗後はwatchdogで再生成、古い候補はrebaseしない|なし|

## 4. 修正前後の構成

以前：Daily cron → fetch → generation/test → ops-state CAS → Pages。Gold cron → API moving ref → latest pair → 配分成功時だけ価格 → 同一jobでmain push。

以後：Daily＋watchdog → 銘柄別bounded retry → 完了後の生成時刻 → 既存台帳＋first-capture archive → 既存ops-state CAS。persist確定SHAから通知、ACK未着なら再送。Pagesはpersist後の独立経路。Goldはイベント＋polling＋watchdog → git/APIでref確定 → SHA固定archive pair → 期限内のみ配分追記、期限外は分離監査receipt。価格は前日確定配分と当日検証価格で独立。Gold writerは隔離job、CAS＋prefix保護。

## 5. 変更対象

TQQQ: lib/official-data.ts, lib/resilient-http.mjs, lib/signal-archive.mjs, lib/market-calendar.ts, lib/forward-watchdog.mjs, scripts/generate-daily.ts, scripts/generate-phase5-forward.ts, scripts/forward-watchdog.mjs, scripts/notify-gold50.mjs, app/page.tsx, package.json, Daily/Phase5/watchdog workflows, 回帰テスト。

Gold50: src/long-forward.mjs, src/forward-valuation.mjs, src/resilient-http.mjs, src/forward-watchdog.mjs, src/watchdog-runner.mjs, site/forward.html, Forward/CI/watchdog workflows, 回帰テスト。src/shadow.mjsは既存validateSource関数をexportするだけで、frozen mapper/判定条件を変更しない。

## 6. 検証・本番状況

本書の初回コミット時点は実装済み・ローカル検証中。PR/CI/main/本番/Pagesの結果は最終受入記録で追記する。PR作成やDUPLICATEのみで技術完了や20日安定を宣言しない。

ベースライン：TQQQ core 593/593、Gold54/54成功。旧カレンダーテストは未モデル化の13:00終値を16:15まで拒否する前提で、新しい公式根拠に合わせ13:15前の拒否と13:15後の受理へ更新。旧schedule allowlistは新watchdogを追加した4種類に限定し、watchdogのwrite/trading権限禁止を別テストで強化した。テストの失敗を無条件に無視しない。

## 7. 不変性

過去のForward、Phase5、Gold配分、Gold価格、Phase Cには変更をコミットしない。Gold writerはJSONLのbyte-prefixも検証。9系列のfreeze、Champion、採用判断、設定、モデルコスト8bps、GAP_RESET計算を変更しない。brokerOrderAllowed=false、証券会社接続/発注なし。生Tiingo OHLCはメモリ内で検証しhash/派生値のみ保存。TQQQのmain保護/CAS/ops-stateは維持。

## 8. 残存リスク・設定

- GitHub全体のscheduler/runner/git/raw/API停止と公式市場データ停止は解消不能な外部依存。watchdogも同じGitHub基盤だけでは独立障害系にならない。外部サービスでのheartbeat監視/バックアップ起動が必要。
- GOLD50_DISPATCH_TOKEN: Gold50 repoだけにcontents:writeを持つ期限付きfine-grained token、または短命GitHub App installation tokenをTQQQ側secretへ設定。repository_dispatch APIの最小権限であり、実装の通知jobはTQQQ contents:read、persistとは分離。現環境のconnectorはsecrets作成不可。未設定なら通知は稼働済みと扱わない。推奨はApp短命token、長期PATを公開/ログへ出さない。
- GitHub built-in github.tokenのread-only認証・git transportは追加secret不要。Tiingo既存secretは保持する。
- 代替providerは自動切替しない。Nasdaqは未調整Close/Last、Tiingoはraw OHLC＋splitFactorで、配当/分割/日付/履歴改訂の同値性検証が不足。調整価格を混在させるほうが重大。
- Gold50の凍結t+1モデルと上流の遅延後executionDateは依然別概念。遅延を検知・監査するが16日執行を14日価格モデルへ流用しない。モデル変更を要する部分は別研究/ユーザー承認対象。
- カレンダーは公式2026–2028の範囲。新たな特別休場/将来年の公表を保守する。
- 20営業日達成には将来の実観測が必要。修正導入後最初の対象日から9系列すべてのVALID LIVEとGold価格を日別確認し、1件でも欠測/遅延なら原因記録、連続日数をリセット。手動再実行の有無も開示する。

## 9. 一次資料

- https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows （scheduleの遅延・省略、repository_dispatch）
- https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api （403/429、Retry-After、rate reset）
- https://www.nyse.com/markets/hours-calendars （2026–2028の祝日と短縮取引）
- https://github.com/rinko0211/gold50-shadow-monitor/pull/9
- https://github.com/rinko0211/gold50-shadow-monitor/actions/runs/49578528967 （12/15 403）
- https://github.com/rinko0211/gold50-shadow-monitor/actions/runs/50030927580 （12/17 403）
- https://github.com/rinko0211/tqqq-signal-lab/actions/runs/49585121212 （Nasdaq timeout、525テスト通過でもデータ待機）
- https://github.com/rinko0211/tqqq-signal-lab/actions/runs/49586756692 （UPROのみHTML、SSO/QLD記録）
