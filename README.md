# battle-formation

自動配置戦略ゲームの試作。

- `src/core/` … 戦闘シミュレーションのコア（描画に依存しない。画面なしで実行可能）
  - 数値設定は `src/core/config.ts` に集約
- `tests/` … 確認ケース（`npm test`）
- `scripts/stage1.ts` … 段階1の確認値の出力（`npm run stage1`）
