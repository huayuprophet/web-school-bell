import { createRouter, createWebHistory } from 'vue-router'
import HomeView from '@/views/HomeView.vue'
import TasksView from '@/views/TasksView.vue'
import BellsView from '@/views/BellsView.vue'
import SettingsView from '@/views/SettingsView.vue'
import AboutView from '@/views/AboutView.vue'

/** 相对构建（base: './'）时，按入口脚本位置推算部署子路径，兼容开发服务器与子目录部署。 */
function resolveHistoryBase(): string {
  const baseUrl = import.meta.env.BASE_URL
  if (baseUrl !== './') return baseUrl
  const script = document.querySelector<HTMLScriptElement>('script[type="module"][src]')
  if (script?.src) {
    return new URL('..', script.src).pathname
  }
  return '/'
}

const router = createRouter({
  history: createWebHistory(resolveHistoryBase()),
  routes: [
    {
      path: '/',
      name: 'home',
      component: HomeView,
    },
    {
      path: '/tasks',
      name: 'tasks',
      component: TasksView,
    },
    {
      path: '/bells',
      name: 'bells',
      component: BellsView,
    },
    {
      path: '/settings',
      name: 'settings',
      component: SettingsView,
    },
    {
      path: '/about',
      name: 'about',
      component: AboutView,
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/',
    },
  ],
})

export default router
