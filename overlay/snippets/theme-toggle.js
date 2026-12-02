/* [dsh-purge-plus] 演练台主题：完全镜像宿主，没有自己的开关。
 *
 * 为什么不再有按钮：宿主已经有「设置 → 外观」，演练台再放一个三态开关就是同一件事的
 * 第二套控制面 —— 两处不一致时没人说得清哪个在生效。所以这里只做镜像：
 * 宿主深色，演练台就深色；宿主浅色，演练台就浅色。没有「覆盖」入口。
 *
 * 数据源只有宿主自己写的两个标记（dsh-client-ui-theme/lib/index.js:157-158）：
 *   document.body[data-ds-dark-theme]              存在 = 宿主当前是深色
 *   document.documentElement[data-ds-theme-source] light|dark|system = 宿主已初始化
 *
 * 关键：宿主选「system」时，是**它**去解析 prefers-color-scheme，再把结果写成上面那个
 * 布尔属性。我们跟的是解析后的结果，不是偏好值 —— 所以「宿主深色 + 系统浅色」这种
 * 组合下两边也不会分叉。只有宿主还没初始化（两个标记都没有）时才回落到系统偏好。
 *
 * 三条硬约束：
 *   1. 只写 .rt-dock / .rt-full 的 data-theme，绝不碰 <html> / <body>；
 *   2. 不写 localStorage、不建 DOM 节点、不注入样式 —— 没有可持久化的状态；
 *   3. 任何失败都静默：主题是装饰，不能把面板搞崩。
 */

(function () {
  var CONTAINERS = '.rt-dock,.rt-full';
  var HOST_ATTR = 'data-ds-dark-theme';
  var SOURCE_ATTR = 'data-ds-theme-source';
  var DARK = 'dusk';
  var LIGHT = 'white';

  /** 宿主还没初始化时的兜底：跟系统偏好。取不到就当深色（与历史默认一致）。 */
  function systemDark() {
    try {
      var mm = window.matchMedia;
      if (typeof mm !== 'function') return true;
      return mm('(prefers-color-scheme: light)').matches ? false : true;
    } catch (e) { return true; }
  }

  /** 宿主当前是不是深色。宿主未初始化时回落到系统偏好。 */
  function hostDark() {
    try {
      var body = document.body;
      if (body && typeof body.hasAttribute === 'function' && body.hasAttribute(HOST_ATTR)) return true;
      var root = document.documentElement;
      var source = root && typeof root.getAttribute === 'function' ? root.getAttribute(SOURCE_ATTR) : '';
      /* 宿主初始化过（source 有值）却没打深色标记 → 浅色。
         两个标记都没有 → 宿主还没起来，按系统猜，等它的 mutation 纠正。 */
      if (!source) return systemDark();
      return false;
    } catch (e) { return systemDark(); }
  }

  function mode() { return hostDark() ? DARK : LIGHT; }

  function containers() {
    try {
      var out = [];
      var nodes = document.querySelectorAll(CONTAINERS);
      for (var i = 0; i < nodes.length; i += 1) out.push(nodes[i]);
      return out;
    } catch (e) { return []; }
  }

  /** 把宿主当前的明暗写到演练台容器上。只改变化的那一处，避免每次 mutation 都重排。 */
  function apply() {
    var next = mode();
    var list = containers();
    var wrote = 0;
    for (var i = 0; i < list.length; i += 1) {
      try {
        if (list[i].getAttribute('data-theme') !== next) {
          list[i].setAttribute('data-theme', next);
          wrote += 1;
        }
      } catch (e) { /* 单个容器失败不影响其它 */ }
    }
    return { theme: next, containers: list.length, wrote: wrote };
  }

  /** 宿主切主题 / 容器后挂载：都靠这一个观察器。 */
  function observe() {
    try {
      if (typeof window.MutationObserver !== 'function') return;
      var timer = null;
      var mo = new window.MutationObserver(function () {
        if (timer) return;
        /* 流式输出时 subtree mutation 每秒几十次；去抖后每次只跑一次 apply，
           属性没变时 apply 内部也不会重复写。 */
        timer = setTimeout(function () { timer = null; apply(); }, 120);
      });
      var target = document.documentElement || document.body;
      if (!target) return;
      mo.observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [HOST_ATTR, SOURCE_ATTR],
      });
    } catch (e) { /* 没有 MutationObserver 就只在启动时应用一次 */ }
  }

  /** 宿主没初始化时我们跟系统偏好走，那条路径要自己听系统变化。 */
  function watchSystem() {
    try {
      var mm = window.matchMedia;
      if (typeof mm !== 'function') return;
      var q = mm('(prefers-color-scheme: light)');
      var onChange = function () { apply(); };
      if (typeof q.addEventListener === 'function') q.addEventListener('change', onChange);
      else if (typeof q.addListener === 'function') q.addListener(onChange);
    } catch (e) { /* 老浏览器没有 addEventListener 就算了 */ }
  }

  function boot() {
    apply();
    observe();
    watchSystem();
  }

  try {
    window.__dshPurgeTheme = {
      mode: mode,
      hostDark: hostDark,
      apply: apply,
      count: function () { return containers().length; },
    };
    if (document && document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  } catch (e) { /* 主题是可选装饰，任何失败都不能影响面板 */ }
})();
