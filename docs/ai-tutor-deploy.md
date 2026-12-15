# 水母助教与网站部署

同学登录后，可以在知识点、课件和刷题页面右下角点「可以问我问题」。助教根据当前章节和问题匹配站内知识点，并给出可打开的课程链接。云端问答暂不可用时，界面会标明资料模式。

云端回复支持 Markdown 和 LaTeX。行内公式可用 $...$ 或 \(...\)，独立公式可用 $$...$$ 或 \[...\]。Flask 直接加载仓库中的渲染资源，运行网站时无需安装 Node.js 或访问公共 CDN。

升级渲染依赖后，在仓库根目录运行 `npm --prefix scripts/tutor-format ci` 和 `npm --prefix scripts/tutor-format run build`，并提交生成的静态资源。

## 免费云端模型

使用 Cloudflare Workers Free 上的 `@cf/zai-org/glm-4.7-flash`。根据官方规则，免费计划每天提供 10,000 Neurons，超限请求失败，额度在北京时间 08:00 重置。站内另设每人每天 20 次、全站每天 120 次云端尝试上限，避免少数账号占满额度。应用只调用这一个模型。保持 Workers Free 并避免启用付费额度，平台免费配额才是费用边界。 [Workers AI 价格](https://developers.cloudflare.com/workers-ai/platform/pricing/)

负责部署的成员开通 Workers Free，通过 **Workers AI → Use REST API** 创建该账号专用令牌并拿到 Account ID。把下列变量配置到 Flask 服务端，然后重启。 [Cloudflare REST API 设置](https://developers.cloudflare.com/workers-ai/get-started/rest-api/)

| 变量 | 含义 |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 账号 ID |
| `CLOUDFLARE_API_TOKEN` | Workers AI API 令牌 |
| `CS_STUDY_WORKERS_AI_FREE` | 确认使用 Workers Free 后设为 `1` |

密钥由部署负责人保管，使用托管平台的私有配置或服务器环境变量。模型接收同学提交的问题、最近对话和相关课程摘要。课件 PDF、登录信息和原始答题记录留在本站。

## 部署到网页

这个网站由 Flask 运行，使用两个 SQLite 文件。选能运行 Python WSGI、访问 `api.cloudflare.com` 并保留本地文件的托管服务。课程小组可用 PythonAnywhere 免费版试运行。免费账号提供一个网页应用和 512 MiB 磁盘，应用有一个月的有效期，Cloudflare API 在允许访问的域名列表上。 [免费账号规格](https://help.pythonanywhere.com/pages/FreeAccountsFeatures/) · [外部 API 列表](https://www.pythonanywhere.com/whitelist/)

1. 将准备发布的提交部署到服务器，从可访问私有仓库的环境获取源码。服务器目录应包含 `app.py`、`quiz.db`、`learning/slides/` 和 `static/bank/`。部署前确认课件与题库允许在选定访问范围内提供。
2. 按托管平台的 Flask 指引建立 Python 3.13 虚拟环境，执行 `python -m pip install -r requirements.txt`。在 WSGI 文件中加入项目的绝对路径，并在导入前配置上面的变量。HTTPS 环境同时设置 `CS_STUDY_HTTPS=1`。
3. WSGI 入口使用 `from app import app as application`。启用平台的 HTTPS，再重新加载网站。保留 `instance/accounts.sqlite3` 和运行中的 `quiz.db`，部署更新时避免用仓库中的题库文件覆盖线上作答数据。 [Flask 部署指南](https://help.pythonanywhere.com/pages/Flask/) · [环境变量设置](https://help.pythonanywhere.com/pages/EnvironmentVariables/)
4. 打开托管平台给出的地址，登录并进入第一章，点「可以问我问题」发送「什么是补码溢出」。收到云端回答后，到 Workers AI 用量页确认请求产生在预期账号。
