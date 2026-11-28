# battle-formation

自動配置戦略ゲームの試作。

## 遊び方

```bash
npm install
npm run dev      # 開発サーバー（表示された URL をブラウザで開く）
npm run build    # 静的ファイルを dist/ に出力（dist/index.html をそのまま配信可能）
```

## 構成

- `src/core/` … 戦闘シミュレーションのコア（描画に依存しない。画面なしで実行可能）
  - 数値設定は `src/core/config.ts` に集約
- `src/data/presets.ts` … 敵プリセット（標準型・団子型・分散型）
- `src/ui/` … 設定画面・戦闘画面（TypeScript + Canvas 2D）
- `tests/` … 確認ケース（`npm test`）
- `scripts/stage1.ts` / `scripts/stage2.ts` … 段階1・2の検証（`npm run stage1` / `npm run stage2`）
- `docs/stage2-results.md` … 段階2の検証結果
