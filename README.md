# 通用打铃系统

纯前端通用打铃系统（Vue 3 + Vite + Naive UI）。任务配置与铃声文件都从用户选择的项目文件夹中读取，无需后端服务。

## 启动

```sh
npm install
npm run dev
```

生产构建：`npm run build`。

> 可读写目录访问依赖 File System Access API，需使用 Chrome / Edge 并在 `localhost` 或 HTTPS 环境下打开。其他浏览器会自动降级为只读模式（`webkitdirectory`），修改保存在浏览器本地，可导出 `config.json`。

## 使用方式

1. 点击右上角「选择文件夹」（或在「系统设置」中选择）选定项目文件夹。应用会递归扫描其中的音频文件和配置文件，并记住该文件夹，下次打开自动恢复。
2. 在「播放任务」中点击「添加任务」，填写任务名称、播放时间、响铃文件（在目录树中勾选并在穿梭框中用 ↑ / ↓ 调整播放顺序）、播放时长（秒，可选）、响铃音量，并逐个勾选周一至周日是否重复播放（全部不勾选表示不自动播放，仅手动执行）。每项任务可单独设置音量，也可在任务列表中点击音量百分比直接调整。
   - 播放时长按多个铃声的顺序累计计时：如设置为 `10` 秒，则播到第 10 秒结束任务；若 4 个铃声各 4 秒，则会播到第 3 个铃声的第 2 秒结束。留空表示播完所有铃声。导航栏的「上次运行 / 正在运行」任务同样继承该配置，点击「执行」时会按相同播放时长运行。
3. 任务新增、编辑、删除、音量或启用状态变更时，会自动写回项目文件夹中的配置文件；也可手动点击「保存配置」。
4. 在「铃声管理」中可试听文件夹内的铃声，或在可读写模式下上传新的铃声文件（写入 `bells/` 目录）。
5. 首次使用需点击「启用声音」完成浏览器音频授权，之后系统会在设定时间按星期自动播放对应铃声。

## 项目文件夹结构与配置格式

配置文件优先读取 `config.json`，其次支持 `tasks.json`、`schedule.json`、`bell-tasks.json`、`settings.json`；新增配置默认写入 `config.json`（若已有配置文件则写回原文件）。

```text
my-school-bell/
├── config.json
└── bells/
    ├── class-begin.mp3
    └── class-over.wav
```

```json
{
  "version": 1,
  "tasks": [
    {
      "id": "task-1",
      "name": "上课铃",
      "time": "08:00",
      "bell": "bells/class-begin.mp3",
      "bells": ["bells/class-begin.mp3", "bells/class-over.wav"],
      "weekdays": [1, 2, 3, 4, 5],
      "enabled": true,
      "volume": 0.8,
      "durationSeconds": 10
    }
  ]
}
```

- `time`：`HH:mm`（24 小时制）
- `bell`：首个响铃文件相对于项目文件夹的路径（兼容旧配置）；留空则使用默认提示音
- `bells`：按顺序播放的响铃文件路径数组；留空或 `[]` 则使用默认提示音（旧配置只有 `bell` 时会自动兼容）
- `weekdays`：`1`=周一 … `7`=周日；为空数组 `[]` 表示不自动播放，仅手动执行
- `enabled`：是否启用
- `volume`：该任务的播放音量，`0`~`1`（也支持 `0`~`100` 百分比）；缺省为 `1`（100%）
- `durationSeconds`：累计播放时长（秒），按 `bells` 顺序累计计时，达到即结束任务；设为 `0`、缺省或省略表示不限制时长、播完所有铃声（也兼容 `duration` / `playDuration` / `playbackDuration` / `playSeconds`，支持 `"10"` / `"10s"` / `"10秒"`）
- 支持音频格式：mp3 / wav / ogg / m4a / aac / flac / webm / opus（以浏览器解码能力为准）
