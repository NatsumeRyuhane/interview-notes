# 面试手记

> **源码公开，非开源项目（Source Available）**
>
> 欢迎查阅源码。受邀招聘评审可在评审期间本地运行、演示并在面试中修改。业务部署、产品集成、再分发及商业使用需事先取得书面许可。详见 [LICENSE](LICENSE)。

根据岗位说明和简历准备面试提纲，按问题记录回答，结束后按轮次回看。面试中可以邀请同事各自记笔记，也可以根据当前笔记生成追问。提纲和追问都能手写。

## 本机启动

需要 Docker 和支持 `up --wait` 的 Docker Compose。首次构建需联网。使用 macOS 或 Linux 终端，在解压后的项目根目录操作。

1. 执行 `cp .env.example .env`。已有配置时保留原文件。
2. 只用手写功能可保持空配置。要生成提纲和追问，在 `.env` 填入自己的 `OPENROUTER_API_KEY` 和支持 JSON Schema 的 `OPENROUTER_MODEL`。本机 HTTP 请将 `INIU_REVIEW_PASSWORD` 留空。若 8000 端口已占用，可设 `INIU_PORT=18000`。
3. 执行 `docker compose --env-file .env -f deploy/compose.yaml up --build -d --wait`，打开 [面试手记](http://127.0.0.1:8000/)。改过端口时请同步修改网址。

执行 `docker compose --env-file .env -f deploy/compose.yaml down` 可停服并保留数据卷。

## 第一次使用

本机启动时数据库为空，工作区按浏览器隔离，不预置演示站的团队数据。填写署名，点「新建候选人」，新增岗位并录入虚构材料。新建面试后，手写问题或生成提纲，保存后开始面试。选题、记下回答，确认已保存再结束。用同一浏览器和地址回看记录。

同场记录可点「邀请同事」，在本机另一个浏览器打开邀请地址，用一次性邀请码加入。请保留浏览器站点数据，否则可能失去工作区入口。

**仅限虚构材料。** 开启生成后，相关岗位说明、简历或手记会发给外部模型，调用可能收费。请核对建议中的事实和引文，由面试官自行判断。本机默认仅监听回环地址，请勿直接对公网开放服务或提交 `.env`。

## 实现与来源

提纲选存、问题串、追问依据校验、协作手记和跨轮回看由本项目实现。前端使用 React、TypeScript、Vite 和 Lucide，后端使用 FastAPI、Uvicorn、HTTPX 与 SQLite，模型通过 OpenRouter 接入。Docker Compose 负责启动服务，Nginx 提供网页与 API 代理。
