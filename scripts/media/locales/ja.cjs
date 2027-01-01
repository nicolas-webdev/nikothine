// Fictional examples shown in the screenshots. The app displays their stored
// text verbatim, just as it does for real skill files and profile names.
module.exports = {
  profiles: {
    Everyday: ["日常の開発", "コードレビューやテストなど、普段の開発に使うスキル。"],
    Frontend: ["フロントエンド", "画面の実装と使い勝手の改善。"],
    Backend: ["バックエンド", "API、データベース、インフラの開発。"],
    "Release week": ["リリース準備", "デプロイからリリースノートの作成まで。"],
    Writing: ["執筆", "ドキュメントやメモの作成と調査。"],
  },
  skills: {
    "api-design": [
      "REST API のエンドポイント、エラー形式、ページネーションを統一します。",
      ["リソース名は複数形にします。", "エラーは共通の形式で返します。", "一覧にはページネーションを実装します。"],
    ],
  },
  rules: {
    "# Working agreements": "# 開発ルール",
    "Read the surrounding code before changing it.": "変更する前に周辺のコードを読む。",
    "Keep changes small and focused on one task.": "一度に変更する範囲は小さく、一つの作業に絞る。",
    "Run the tests for the code you touched.": "変更したコードに関連するテストを実行する。",
    "Run the full test suite before every commit.": "コミットする前に毎回すべてのテストを実行する。",
    "Prefer the standard library over a new dependency.": "依存関係を追加する前に、標準ライブラリで対応できないか検討する。",
    "Ask before deleting data or rewriting history.": "データの削除や履歴の書き換えは事前に確認する。",
    "Write commit messages in the imperative mood.": "コミットメッセージは命令形で書く。",
    "Update the docs when behaviour changes.": "挙動を変更したらドキュメントも更新する。",
    "Mention behaviour changes in the pull request.": "挙動の変更はプルリクエストに記載する。",
    "Never put secrets in code, logs or commits.": "コード、ログ、コミットに機密情報を残さない。",
    "Leave the code a little clearer than you found it.": "変更前より少しでも読みやすいコードにする。",
    "Say what you checked and what you could not.": "確認したことと、確認できなかったことを伝える。",
  },
};
