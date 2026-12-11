import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox, ElNotification } from 'element-plus'
import { useConfigStore } from '@renderer/store'
import { bytes, displayName, isHistory } from '../utils/downloadFormat'

export function useDownloadsPage() {
  const store = useConfigStore()
  const state = reactive({ tasks: [], series: [], maxConcurrent: 2, revision: -1, warning: '' })
  const loading = ref(true)
  const loadError = ref('')
  const filter = ref('all')
  const search = ref('')
  const pending = reactive(new Set())
  const clearing = ref(false)
  const dialogVisible = ref(false)
  const editingId = ref(null)
  const submitting = ref(false)
  const changingLimit = ref(false)
  const formError = ref('')
  const advanced = ref([])
  const form = reactive({
    url: '',
    dir: '',
    filename: '',
    query: [],
    cookie: '',
    connections: 8,
    joinSeries: false,
    seriesName: ''
  })
  const filters = [
    { key: 'all', label: '全部' },
    { key: 'ongoing', label: '进行中' },
    { key: 'complete', label: '已完成' },
    { key: 'cancelled', label: '已取消' }
  ]
  function matches(task, key) {
    if (key === 'all') return true
    if (key === 'ongoing') return !isHistory(task)
    if (key === 'complete') return ['complete', 'partial'].includes(task.status)
    return task.status === key
  }
  const counts = computed(() =>
    Object.fromEntries(
      filters.map(({ key }) => [key, state.tasks.filter((task) => matches(task, key)).length])
    )
  )
  const activeCount = computed(() => state.tasks.filter((task) => task.status === 'active').length)
  const totalSpeed = computed(() =>
    state.tasks.reduce((sum, task) => sum + (task.status === 'active' ? task.downloadSpeed : 0), 0)
  )
  const visibleTasks = computed(() =>
    state.tasks
      .filter(
        (task) =>
          matches(task, filter.value) &&
          displayName(task).toLowerCase().includes(search.value.trim().toLowerCase())
      )
      .sort(
        (a, b) =>
          Number(isHistory(a)) - Number(isHistory(b)) ||
          (isHistory(a) ? b.updatedAt - a.updatedAt : a.createdAt - b.createdAt)
      )
  )

  function playCompletionSound() {
    const AudioContext = window.AudioContext || window.webkitAudioContext
    if (!AudioContext) return
    try {
      const audio = new AudioContext()
      const start = audio.currentTime
      for (const [offset, frequency] of [
        [0, 784],
        [0.16, 1046]
      ]) {
        const tone = audio.createOscillator()
        const volume = audio.createGain()
        tone.type = 'sine'
        tone.frequency.value = frequency
        volume.gain.setValueAtTime(0, start + offset)
        volume.gain.linearRampToValueAtTime(0.12, start + offset + 0.02)
        volume.gain.exponentialRampToValueAtTime(0.001, start + offset + 0.18)
        tone.connect(volume).connect(audio.destination)
        tone.start(start + offset)
        tone.stop(start + offset + 0.18)
      }
      if (audio.state === 'suspended') void audio.resume().catch(() => {})
      setTimeout(() => void audio.close(), 500)
    } catch {
      // 音频不可用时仍显示完成提示。
    }
  }
  function showCompletion(task) {
    if (task.status === 'complete') playCompletionSound()
    ElNotification({
      title: task.status === 'partial' ? '文件不完整，已合并可用部分' : '下载完成',
      message: `${displayName(task)} · 点击打开所在文件夹`,
      type: task.status === 'partial' ? 'warning' : 'success',
      position: 'bottom-right',
      duration: 8000,
      onClick: () => void openTarget(task, 'dir')
    })
  }
  function apply(data) {
    if (data.revision < state.revision) return
    if (state.revision >= 0) {
      const previous = new Map(state.tasks.map((task) => [task.id, task.status]))
      for (const task of data.tasks) {
        if (
          ['complete', 'partial'].includes(task.status) &&
          previous.has(task.id) &&
          !['complete', 'partial'].includes(previous.get(task.id))
        ) {
          showCompletion(task)
        }
      }
    }
    Object.assign(state, data)
  }
  async function load() {
    loading.value = true
    loadError.value = ''
    try {
      apply(await window.api.list())
    } catch (error) {
      loadError.value = error.message || '下载记录加载失败'
    } finally {
      loading.value = false
    }
  }
  async function operate(method, task) {
    if (pending.has(task.id)) return
    pending.add(task.id)
    try {
      apply(await window.api[method](task.id))
    } catch (error) {
      ElMessage.error(error.message)
    } finally {
      pending.delete(task.id)
    }
  }
  async function clearAll() {
    if (clearing.value || !state.tasks.length) return
    try {
      await ElMessageBox.confirm(
        '将停止正在下载的任务并清空所有记录。已下载的文件和临时分片会保留在原位置。',
        '清空所有记录',
        { confirmButtonText: '清空记录', cancelButtonText: '取消', type: 'warning' }
      )
    } catch {
      return
    }
    clearing.value = true
    try {
      apply(await window.api.clearAll())
      filter.value = 'all'
      search.value = ''
      ElMessage.success('记录已清空，下载文件已保留')
    } catch (error) {
      ElMessage.error(error.message)
    } finally {
      clearing.value = false
    }
  }
  function openNew() {
    editingId.value = null
    Object.assign(form, {
      url: store.url,
      dir: store.dir,
      filename: store.filename,
      query: store.query.map((item) => ({ ...item })),
      cookie: '',
      connections: store.connections,
      joinSeries: false,
      seriesName: ''
    })
    advanced.value = []
    formError.value = ''
    dialogVisible.value = true
  }
  function editTask(task) {
    editingId.value = task.id
    Object.assign(form, {
      url: task.url,
      dir: task.dir,
      filename: task.filename,
      query: task.query.map((item) => ({ ...item })),
      cookie: '',
      connections: task.connectionsLimit,
      joinSeries: Boolean(task.seriesId),
      seriesName: task.seriesName || ''
    })
    advanced.value = ['advanced']
    formError.value = task.needsCookie ? '请重新填写此任务使用的 Cookie。' : ''
    dialogVisible.value = true
  }
  function resume(task) {
    if (task.needsCookie) editTask(task)
    else operate('resume', task)
  }
  async function chooseDir(formData) {
    try {
      const dir = await window.api.chooseDir()
      if (dir) formData.dir = dir
    } catch (error) {
      formError.value = error.message
    }
  }
  async function submit(formData) {
    if (submitting.value) return
    formError.value = ''
    if (!formData.url.trim() || !formData.dir) {
      formError.value = '请填写下载地址并选择保存目录。'
      return
    }
    if (!editingId.value && formData.joinSeries && !formData.seriesName.trim()) {
      formError.value = '请输入系列名称。'
      return
    }
    if (
      editingId.value &&
      state.tasks.find((task) => task.id === editingId.value)?.needsCookie &&
      !formData.cookie.trim()
    ) {
      formError.value = '请重新填写 Cookie。'
      return
    }
    submitting.value = true
    try {
      const payload = {
        ...formData,
        query: formData.query.map(({ key, value }) => ({ key, value })),
        url: formData.url.trim(),
        filename: formData.filename.trim(),
        seriesName: formData.joinSeries ? formData.seriesName.trim() : ''
      }
      const result = editingId.value
        ? await window.api.resume(editingId.value, payload)
        : await window.api.add(payload)
      apply(result)
      if (!editingId.value) {
        const savedSettings = { ...payload }
        delete savedSettings.cookie
        delete savedSettings.joinSeries
        delete savedSettings.seriesName
        Object.assign(store, savedSettings, { query: formData.query.map((item) => ({ ...item })) })
      }
      dialogVisible.value = false
      filter.value = 'all'
      search.value = ''
    } catch (error) {
      formError.value = error.message || '添加失败，请重试'
    } finally {
      submitting.value = false
    }
  }
  async function changeLimit(value) {
    changingLimit.value = true
    try {
      apply(await window.api.setConcurrency(value))
    } catch (error) {
      ElMessage.error(error.message)
    } finally {
      changingLimit.value = false
    }
  }
  async function openTarget(task, kind) {
    try {
      await window.api.openTarget(task.id, kind)
    } catch (error) {
      ElMessage.error(error.message)
    }
  }
  const pendingSeries = reactive(new Set())
  async function seriesAction(method, group, ...args) {
    if (pendingSeries.has(group.id)) return
    pendingSeries.add(group.id)
    try {
      apply(await window.api[method](group.id, ...args))
    } catch (error) {
      ElMessage.error(error.message)
    } finally {
      pendingSeries.delete(group.id)
    }
  }
  async function openSeriesOutput(group) {
    try {
      await window.api.openSeriesOutput(group.id)
    } catch (error) {
      ElMessage.error(error.message)
    }
  }
  let unsubscribe
  onMounted(() => {
    // Subscribe first; revisions prevent an older initial response overwriting a live update.
    unsubscribe = window.api.onChange(apply)
    load()
  })
  onUnmounted(() => unsubscribe?.())

  return {
    state,
    loading,
    loadError,
    filter,
    search,
    pending,
    pendingSeries,
    clearing,
    dialogVisible,
    editingId,
    submitting,
    changingLimit,
    formError,
    advanced,
    form,
    filters,
    counts,
    activeCount,
    totalSpeed,
    visibleTasks,
    load,
    operate,
    clearAll,
    openNew,
    editTask,
    resume,
    chooseDir,
    submit,
    changeLimit,
    openTarget,
    seriesAction,
    openSeriesOutput,
    bytes
  }
}
