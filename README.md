# Time Machine Times

指定した過去の日付と場所について、公開記録を収集し、その日の新聞風Web紙面として再構成するアプリ。

本文を転載するのではなく、出典に基づく短い要約をローカルLLMで生成し、各記事から原典へリンクする。

## 現在できること

- 日付・場所を指定して紙面作成を依頼
- 作成依頼、収集、ローカルLLM要約、完成紙面の表示
- 気象庁の日別観測を天気記事として収集
- 気象庁の地震月報を、東京版では首都圏内・M3.0以上に絞って社会欄候補として収集
- 完成済み紙面と作成依頼の一覧表示
- 失敗した依頼だけを一覧から再作成

## 構成

| 役割 | 技術 |
|---|---|
| Web/API・収集 | Cloudflare Workers |
| 構造化データ・ジョブ | Cloudflare D1 |
| 原表・取得データ | Cloudflare R2 |
| 要約生成 | ローカルの llama.cpp server（OpenAI互換API） |

Workersは収集と保存、ジョブの貸出を担当する。LLMの実行はローカルバッチだけが行う。Cloudflare上で推論はしない。

## 開発を始める

```sh
npm install
cp .env.example .env.local
```

`.dev.vars` にはローカルWorker用の `INTERNAL_API_TOKEN` を置く。`.env.local` にはローカルLLMバッチ用の接続先を置く。どちらもGit管理しない。

```sh
npm run dev
```

ブラウザで `http://127.0.0.1:8787` を開く。

## ローカルLLMで紙面を作る

llama.cpp serverを起動した状態で、紙面作成依頼を出してから実行する。

```sh
npm run llm:batch
```

このコマンドは次を順に行う。

1. `queued` の依頼から公開記録を収集する。
2. D1に積まれた生成ジョブを取得する。
3. llama.cppの `/v1/chat/completions` で要約を作る。
4. 記事と出典リンクをD1へ保存する。

対象の版を絞る場合は `.env.local` の `TIMEMACHINE_EDITION_ID` を指定する。通常は指定不要で、未処理の依頼をまとめて処理する。

## 本番へ反映する

Cloudflare APIトークンを `.env.local` に置く。

```sh
npm run cf -- d1 migrations apply timemachine-times --remote
npm run deploy
```

本番LLMバッチ用には `.env.production.example` を `.env.production.local` へコピーし、本番Workerの `INTERNAL_API_TOKEN` と同じ値を `TIMEMACHINE_API_TOKEN` に設定する。

```sh
npm run llm:batch:remote
```

## APIと画面

| URL | 用途 |
|---|---|
| `/editions/` | 完成済み紙面一覧 |
| `/editions/{edition_id}` | 紙面 |
| `/edition-requests/` | 作成依頼一覧 |
| `/edition-requests/new` | 作成依頼 |
| `/api/v1/places` | 場所一覧API |
| `/api/v1/editions` | 紙面API |
| `/api/v1/edition-requests` | 作成依頼API |

APIの詳細は [docs/API.md](docs/API.md) を参照。

## データの扱い

情報源ごとに利用条件を確認し、原則として要約と出典リンクだけを表示する。原文、PDF、画像の転載・再配布はしない。採用中・保留・不採用の情報源と理由は [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md) に記録している。

## 開発メモ

- 仕様: [docs/SPEC.md](docs/SPEC.md)
- 運用フロー: [docs/WORKFLOW.md](docs/WORKFLOW.md)
- 作業記録: [docs/WORKLOG.md](docs/WORKLOG.md)
- 引き継ぎ: [docs/HANDOFF.md](docs/HANDOFF.md)
- 残タスク: [TODO.md](TODO.md)

## 確認

```sh
npm run typecheck
npm test
```
