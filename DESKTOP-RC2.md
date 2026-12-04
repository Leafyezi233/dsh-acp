# DSH 0.2.0-rc.2 桌面兼容分支

本分支基于上游 0.14.2，只适配已有图形界面的宿主（Desktop / Web）。
**不要安装旧候选包 `0.14.2-desktop.1`。** 它会把 DSH 核心包复制进 profile，
破坏原生预设的作用域。仅禁用插件不一定会移走残留副本。

原版同时注册一套给独立 ACP 进程用的宿主服务。在桌面已提供
`ArchiveWorkspaceRegistry` 时，插件的 `WorkspaceRegistry` 因重复注册
`workspaceRegistry` 而不能启用。此分支只挂 ACP 接口，复用宿主现有的
工作区、目录选择器、设置和会话服务；不调整内置组件，不新开监听端口。

- 宿主模块由 DSH 提供：运行时引用声明为可选 peer（防止 pnpm 自动安装），
  仅开发构建保留本地类型和测试依赖。不要用 `link:` 把带开发依赖的源码接进桌面。
- 独立 stdio / `serve` 模式请用上游包，不要用此分支。
- 宿主的 HTTP 鉴权保留；默认不开放通用主机操作。仅在可信本机环境试用，
  不要公开绑定该接口，不要复制桌面 Cookie。
- 原版与此兼容版二选一。验收前请勿安装到日用配置。源码地址不是预编译包，
  不建议为 GitHub 源码包放行 pnpm 构建脚本。
- 发行前仍需在真实 Windows Desktop 验证插件启用、现有工作区和目录选择、
  读取及续聊专门创建的测试会话。不需要打开真实聊天来验收。

## 打包验收

使用与受影响桌面版相同的 pnpm 11.7.0，指定独立安装的 DSH CLI `0.2.0-rc.2`：

```sh
npm test
npm pack --ignore-scripts
npm run test:e2e -- /path/to/dsh-rc2-npm-prefix ./dsh-acp-server-0.14.2-desktop.2.tgz
```

测试通过真实 DSH 插件安装器把 tarball 安装到独立 profile，启用 hoisted
布局与自动 peer 安装，检查安装目录里没有 DSH 副本、原生 preset 不报错，
再检查原生会话新建、ACP 读取和续聊。可选环境变量 `DSH_ACP_PREVIOUS_TARBALL`
放旧试装包路径，用于验证旧包会装出副本，再测试正常卸载、重装是否清干净。
直接覆盖旧包在隔离测试中**仍可能留下核心副本**；检测到残留就停止，不启动 DSH，
也不要递归删除真实 profile 的 `@deepseek-ai` 目录。
这不会触碰日用配置，也不等同于 Windows Electron 真机验收。
