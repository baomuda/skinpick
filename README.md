# 肤择 SkinPick

把护肤品的配方表翻成人话：先看你的皮肤需要什么，再看这支东西里装了什么。

- **在线地址**：https://baomuda.github.io/skinpick/
- 纯静态站点：5 个页面 + `styles.css` + `app.js` + `data/*.json`，没有后端、没有构建步骤。

## 五个页面

| 页面 | 做什么 |
| --- | --- |
| `index.html` | 入口：查产品 / 配一套 / 我的化妆台 三张卡 |
| `search.html` | 搜 124 支产品（81 个品牌），按品类、肤质、价格筛；搜不到会给相近词和最接近的几支 |
| `plan.html` | 选肤质 + 诉求 + 单件预算 → 按「卸妆→洁面→水→精华→眼霜→面膜→面霜→防晒」生成方案，带冲突检查 |
| `cabinet.html` | 把在用的产品加进来，两两比对成分冲突 |
| `data.html` | 数据规模与口径 |

## 数据

- `data/products.json`：124 支产品 / 81 个品牌 / 35 个在用成分标记 / 14 个品类
- `data/rules.json`：肤质规则、诉求规则、叠加冲突、使用顺序
- `data/evidence.json`：知识卡片的证据（169 条笔记）
- `data/stats.json`：原始评论 6,616 条 → 清洗后 967 条（14.6%）
- `data/meta.json`：刷新时间与规模（数据页显示的「数据刷新于 …」就来自它）

这些文件由项目里的 `tools/refresh.py` 生成（清洗 → 统计 → 证据 → 产品库 → 体检），每周自动重跑一次，页面上的数字不写死在 HTML 里。

## 本地预览

页面用 `fetch` 读 JSON，不能双击 `file://` 打开，需要起一个静态服务：

```powershell
python -m http.server 8080
# 浏览器打开 http://127.0.0.1:8080/index.html
```

## 更新线上内容

改完本地文件后，重新打包 `dist/skinpick`（或直接改这个目录），然后：

```powershell
git add -A
git commit -m "update"
git push
```

GitHub Pages 会在 1 分钟内自动重新发布。
