# Warriors Line

自動配置戦略ゲームの試作。

## ローカルで起動する

リポジトリは [ot-nemoto/warriors-line](https://github.com/ot-nemoto/warriors-line) です。開発の起点は `develop` です。Node.js 22.12 以降の 22 系で、リポジトリのディレクトリから次を実行します。

```bash
npm ci
npm run dev -- --host 0.0.0.0 --port 5173 --strictPort
```

ブラウザで [http://localhost:5173/](http://localhost:5173/) を開きます。画面の「仕様・動作の確認」から、移動・旋回速度などを確認できます。現行仕様や過去の判断、盤面を再現する方法は [別セッションへの引継ぎ](docs/handoff.md) にまとめています。

## 開発時の確認

```bash
npm test
npm run typecheck
npm run build
```

ビルドした静的ファイルは `dist/` に出力されます。

## 構成

- `src/core/` … 戦闘シミュレーションのコア（描画に依存しない。画面なしで実行可能）
  - 数値設定は `src/core/config.ts` に集約
- `src/data/presets.ts` … 敵プリセット（標準型・団子型・分散型）
- `src/ui/` … 設定画面・戦闘画面（TypeScript + Canvas 2D）
- `tests/` … 確認ケース（`npm test`）
- `scripts/stage1.ts` / `scripts/stage2.ts` … 段階1・2の検証（`npm run stage1` / `npm run stage2`）
- [段階2の検証結果](docs/stage2-results.md) … 初期実装時の検証記録
