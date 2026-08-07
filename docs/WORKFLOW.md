# 作業手順

## 初回セットアップ

1. `npm install` を実行する。
2. `wrangler d1 create timemachine-times` と `wrangler r2 bucket create timemachine-times-archive` を実行する。
3. `wrangler.jsonc` の `database_id` を作成結果のIDに置き換える。
4. `wrangler d1 migrations apply timemachine-times --local` でローカルDBを作る。公開前は同じコマンドに `--remote` を付ける。
5. `.env.local` に `CLOUDFLARE_API_TOKEN` を設定する。`npm run cf -- <wrangler-command>` と `npm run deploy` はこの値を優先して使う。
6. `npm run cf -- secret put INTERNAL_API_TOKEN` で、ローカルLLMバッチ用の秘密トークンを設定する。
7. `npm run dev` で起動する。

## 日常運用

1. 利用者が `POST /api/edition-requests`（紙面のフォーム）に日付と場所を送る。Workerは空の版と `edition_requests` を作り、`queued` として受け付ける。これは公開APIであり、収集元やLLMの内部トークンは渡さない。
2. 収集担当が依頼を確認し、収集プログラムから `POST /internal/source-items` に公開情報を送る。
3. 重複がなければ、同プログラムまたは管理APIがイベントと `generation_jobs` を作成する。紙面APIはこの段階を「要約を作成中」と表示する。
4. `.env.example` を `.env.local` へコピーして、`TIMEMACHINE_API_URL`、`TIMEMACHINE_API_TOKEN`、`LLAMA_CPP_URL`、`LLAMA_CPP_MODEL` を設定する。`npm run llm:batch` はこのファイルを自動読込する。`TIMEMACHINE_EDITION_ID` を省略すると、紙面依頼があり未処理ジョブを持つ版を自動検出してすべて処理する。指定した場合は、その版と同じ日付・場所の未処理ジョブだけを取得する。llama.cppはOpenAI互換の`/v1/chat/completions`を使う。

本番用は `.env.production.example` を `.env.production.local` へコピーし、Workerの `INTERNAL_API_TOKEN` と同じ値を `TIMEMACHINE_API_TOKEN` に設定して `npm run llm:batch:remote` を実行する。ローカルWorker向けの `.env.local` は上書きしない。
5. URLを開き、出典リンク・日付・場所・カテゴリを確認してから `editions.status` を `published` にする。記事が1本以上あり、未処理ジョブがなければ公開APIは「紙面完成」と返す。

### バッチ起点の自動収集

`npm run llm:batch` は、最初に `queued` の紙面依頼を最大8件取得してから、`collection_profiles` に登録された場所別の収集処理を実行する。東京は気象庁の日別観測を投入する。成功時は依頼を `generating` に更新して、そのままローカルLLMで要約する。失敗時は `failed` とエラー理由を保存する。現時点ではプロファイル未登録の場所を自動収集しない。

東京は、提供範囲内（1919〜2023年）なら気象庁地震月報も照合する。首都圏の範囲内でM3.0以上の記録だけを社会欄の候補にし、該当ゼロは正常終了とする。年別ZIP原本とLLMへ渡す該当レコードをR2に保存する。

### 気象庁の日別観測を入れる

`POST /internal/collect/jma/daily` に `date`、`place_id`、`prec_no`、`block_no` を送る。例として東京の気象台は `prec_no: "44"`、`block_no: "47662"`。この処理は原表HTMLをR2へ保存し、天気カテゴリの生成ジョブを1件作る。気象庁のデータは前日分までで、品質管理による修正があり得るため、再収集は冪等にする。

### 自治体・官公庁のRSS/Atomを入れる

先に `POST /internal/sources` で、`source_type: "rss"`、`base_url` にフィードURL、利用条件、信頼度を登録する。そのうえで `POST /internal/collect/feed` に `source_id`、`place_id`、`date` を送る。公開日の先頭が指定日と一致する項目だけを取り込み、地域記事の生成ジョブにする。本文転載の可否は情報源ごとに確認すること。RSSに要約しかない場合、生成もその要約の範囲に制限される。

## 収集元を追加するとき

`sources` に利用条件と信頼度を登録してからアダプタを追加する。robots.txt、利用規約、レート制限を確認し、原文を再配布できない場合は短いメタデータとリンクだけを保存する。
