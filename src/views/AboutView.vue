<script setup lang="ts">
import pkg from '../../package.json'
</script>

<template>
  <div class="about-page">
    <n-card :bordered="false" class="about-card">
      <div class="about-hero">
        <img class="about-logo" src="/logo.svg" alt="通用打铃系统 Logo" />
        <div class="about-title-group">
          <n-flex align="center" :size="10">
            <n-h2 style="margin: 0">通用打铃系统</n-h2>
            <n-tag type="success" size="small" :bordered="false">v{{ pkg.version }}</n-tag>
          </n-flex>
          <n-text depth="3">纯前端定时打铃与铃声管理工具</n-text>
        </div>
      </div>

      <n-divider />

      <n-text depth="2">
        通用打铃系统是一款无需后端服务的纯前端打铃工具。任务配置与铃声文件均从本地项目文件夹读取，
        可按星期定时自动播放，也可为每项任务单独设置响铃文件与音量，适用于学校、单位及各类需要定时提醒的场景。
      </n-text>

      <n-descriptions label-placement="left" :column="1" bordered class="about-meta">
        <n-descriptions-item label="当前版本">
          <n-tag size="small" :bordered="false">v{{ pkg.version }}</n-tag>
        </n-descriptions-item>
        <n-descriptions-item label="技术栈">
          Vue 3 · TypeScript · Vite · Naive UI · Pinia
        </n-descriptions-item>
        <n-descriptions-item label="运行方式">
          纯前端运行，数据保存在本地项目文件夹与浏览器本地，无需服务器
        </n-descriptions-item>
        <n-descriptions-item label="GitHub 仓库">
          <a
            class="about-repo-link"
            href="https://github.com/huayuprophet/web-school-bell"
            target="_blank"
            rel="noopener noreferrer"
          >
            https://github.com/huayuprophet/web-school-bell
          </a>
        </n-descriptions-item>
      </n-descriptions>
    </n-card>
  </div>
</template>

<style scoped>
.about-card {
  max-width: 760px;
}

.about-hero {
  display: flex;
  align-items: center;
  gap: 20px;
  margin-bottom: 20px;
}

.about-logo {
  width: 80px;
  height: 80px;
  flex: none;
  border-radius: 16px;
}

.about-title-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.about-meta {
  margin-top: 20px;
}

.about-repo-link {
  color: #18a058;
  word-break: break-all;
}
</style>
