# 领域文档

工程技能在探索代码库时应如何消费本仓库的领域文档。

## 探索前先读

- 仓库根目录的 **`GLOSSARY.md`**，或
- 若存在仓库根目录的 **`GLOSSARY-MAP.md`**：它指向每个 context 的 `GLOSSARY.md`。读取与主题相关的每个文件。
- **`docs/adr/`**：读取与你即将工作的领域相关的 ADR。多 context 仓库还要检查 `src/<context>/docs/adr/` 下的 context 级决策。

若这些文件不存在，**静默继续**。不要提示缺失，也不要主动建议创建。`/domain-modeling` 技能（经由 `/grill-with-docs` 和 `/improve-codebase-architecture` 进入）会在术语或决策真正确定时按需创建。

## 文件结构

单 context 仓库（大多数仓库）：

```
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-event-sourced-orders.md
│   └── 0002-postgres-for-write-model.md
└── src/
```

多 context 仓库（根目录存在 `GLOSSARY-MAP.md`）：

```
/
├── GLOSSARY-MAP.md
├── docs/adr/                          ← 系统级决策
└── src/
    ├── ordering/
    │   ├── GLOSSARY.md
    │   └── docs/adr/                  ← context 级决策
    └── billing/
        ├── GLOSSARY.md
        └── docs/adr/
```

## 使用 glossary 的词汇

当你的输出命名某个领域概念时（issue 标题、重构提案、假设、测试名），使用 `GLOSSARY.md` 中定义的术语，不要漂移到 glossary 明确避免的同义词。

如果你需要的概念还不在 glossary 中，这是一个信号：要么你在发明项目不使用的语言（重新考虑），要么存在真实缺口（记下来交给 `/domain-modeling`）。

## 标记 ADR 冲突

如果你的输出与现有 ADR 矛盾，明确指出来，而不是悄悄覆盖：

> _与 ADR-0007（event-sourced orders）矛盾，但值得重新打开，因为……_
