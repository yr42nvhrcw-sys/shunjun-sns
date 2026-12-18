# shunjun-sns

旬巡（SHUNJUN）が Instagram と LINE で出す「今週の旬」の画像置き場です。

- Instagram と LINE は、誰でも開ける場所にある画像しか受け付けないため、ここに置きます
- 置くのは、投稿・配信する画像と文、その記録（`log.json`）、出すためのスクリプトだけです
- 料理の写真は、盛り付けイメージ（AI生成）です
- アクセストークンなどの秘密の情報は置きません

## 置き方

- `posts/日付/1.jpg`：表紙（1080×1350、JPEG）
- `posts/日付/2.jpg`：今週の3品の一覧（1080×1350、JPEG）
- `posts/日付/instagram.txt`・`line.txt`：Instagram の文と LINE の文
- `posts/日付/post.json`：予定の時刻、本人のOK（原稿の指紋）、経路ごとの状態
- `log.json`：出した週と料理の記録。同じ料理を続けて出さないために使います
- `scripts/publish.mjs`：確かめる（`--check`）、OKを記録する（`--approve`）、出す（`--publish`）

## 流れ

1. 毎週金曜の夜、Claude が翌週の分を作り、本人に送る
2. 本人が「OK」と返した週だけ、土曜17時に Instagram と LINE へ自動で出す
3. OKの後に原稿が変わったとき、予定の時刻から外れたとき、送れたか分からないときは出さない（送り直さない）
