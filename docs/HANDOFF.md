# 引き継ぎ

## 現在地

空のリポジトリにTime Machine TimesのMVPを新規作成した。正式な収集アダプタはまだ未実装で、内部APIとLLM後処理の基盤を先に作ってある。

情報源の採用可否・利用条件・試験結果は `docs/DATA_SOURCES.md` に集約している。新しい情報源を有効化する前に必ず更新すること。

## 実装済み

- `migrations/0001_initial.sql`: 出典、出来事、生成ジョブ、紙面、記事、記事ごとの出典を分けたD1スキーマ。
- `src/index.ts`: 公開紙面API、出典/出来事/版の登録、ジョブ取得、生成結果登録、LLMバッチから起動する依頼の自動収集。
- `src/page.ts`: 一面とセクションを組む新聞風の最小画面。
- `scripts/local-llm-batch.mjs`: llama.cppのOpenAI互換APIを使う。`TIMEMACHINE_EDITION_ID` を省略すれば依頼済み紙面の未処理ジョブを全件、指定すればその版と同じ日付・場所の未処理ジョブだけを要約して登録する。
- `POST /internal/collect/feed`: 登録済みRSS/Atomを指定日で収集し、地域記事の生成ジョブを作る処理。
- `migrations/0003_edition_requests.sql`: 利用者の紙面作成依頼と進行状態を保存するテーブル。
- `migrations/0004_collection_profiles.sql` と `0005_jma_earthquake_catalog.sql`: 場所ごとの自動収集設定。東京には気象庁日別観測と、1919〜2023年の首都圏周辺・M3.0以上を対象にする地震月報プロファイルを登録する。
- `GET /api/edition-status` と `POST /api/edition-requests`: 紙面の完成状態取得と、日付・場所による公開の作成依頼。新規依頼は収集待ちであり、収集やLLM実行を勝手に完了扱いしない。
- `docs/API.md`: 今後実装する `/api/v1` の正式REST契約。HTMLが新APIへ移る前に、OpenAPI 3.1へ機械可読化する。
- HTML紙面は公開v1 API（場所一覧・紙面・紙面作成依頼）だけを呼ぶよう移行済み。旧 `/api/*` は内部の既存バッチ互換用に残している。
- コレクションのHTMLは `/editions/`（完成紙面一覧）と `/edition-requests/`（依頼一覧）。詳細はそれぞれID付きURLへ遷移する。
- 2025-01-18・東京版（edition ID `0a1ce6bf-ddea-4f7c-ac31-347c7bb6c649`）は、Cronによる気象庁自動収集からIDなしLLMバッチまでを通して、天気記事1件を生成済み。
- 2003-10-11・東京版（edition ID `93e1b5ef-2c22-4515-8cc1-b75de3de1ad1）は、気象庁観測を根拠にした天気記事1件を生成済み。`/editions/93e1b5ef-2c22-4515-8cc1-b75de3de1ad1` で確認できる。

## 次にやること

1. `queued` / `failed` の依頼を収集担当が見るための最小管理画面、または安全な内部一覧APIを追加する。
2. 収集元ごとに利用条件を確認し、自治体広報などのプロファイルとアダプタを追加する。
3. イベントの自動クラスタリングと基礎重要度の算出を追加する。
4. 管理画面でソース・イベント・生成記事をレビューできるようにする。
5. `.env.production.example` を `.env.production.local` へコピーし、本番 `INTERNAL_API_TOKEN` と同じ値を設定して `npm run llm:batch:remote` を実行できるようにする。
6. `TODO.md` の経年表現をCSSだけで実装し、可読性を確認する。
7. 同じ日付・場所に複数版を作る前に、生成ジョブを `edition_id` へ直接関連付けるマイグレーションを追加する。
# 引き継ぎ

## 2026-08-07

- 東京版（2025-01-17、edition ID `ed6bf0be-40bf-4dfe-8b3d-1f063d70115e`）には天気・経済・政治・生活・スポーツ・文化の6記事を登録済み。
- スポーツ欄はWorld Athleticsの公式マスコット発表を使用。本文・画像の転載はせず、短い要約と公式ページへのリンクのみを表示する。詳細は `docs/DATA_SOURCES.md` を参照。
- 文化欄は文化庁の翻訳コンクール結果を使用。個人名は掲載せず、集計値と公式発表内の予定だけを要約する。
- Cloudflare D1 `timemachine-times`（APAC、ID `9145822a-bf08-447e-8b2c-04bae1acd7db`）とR2 `timemachine-times-archive` は作成済み。
- Cloudflare R2 `timemachine-times-archive` は作成済み。本番Workerは `https://timemachine-times.kusanaginoturugi.workers.dev` へデプロイ済み（Version `1e2c7535-2934-4a16-b8f9-b8583fb6272b`）で、D1の0006まで適用済み。東京の地震カタログは首都圏内・M3.0以上へ絞っている。`INTERNAL_API_TOKEN` の本番Secretは設定済み。Cronは削除済みで、収集は `npm run llm:batch:remote` が開始する。
