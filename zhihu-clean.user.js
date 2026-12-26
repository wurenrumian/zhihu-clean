// ==UserScript==
// @name         知乎清净模式（去侧栏 + 黑名单）
// @name:en      Zhihu Clean Mode (Sidebars + Blacklist)
// @namespace    https://github.com/wuren/zhihu-clean
// @version      2.4.8
// @description  隐藏知乎左右侧栏、推荐发布框、看山、顶栏红点和标题消息前缀；正文居中；解除知乎复制限制；折叠过长回答；自动跟随系统切换深浅主题；支持屏蔽用户、黑名单过滤、同步知乎黑名单以及导入导出。
// @author       wuren
// @license      LicenseRef-MITNC-1.0
// @match        *://*.zhihu.com/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @noframes
// ==/UserScript==

/**
 * 设计要点
 * 1. 洁净阅读：隐藏左右侧栏、推荐页“分享此刻的想法”发布框、右下角看山，正文居中。
 * 2. 黑名单：可在信息流 / 回答 / 评论区 / 专栏作者旁点「屏蔽」，调用知乎官方接口拉黑；
 *    列表满或非 www 页面自动降级到本地黑名单。屏蔽后默认隐藏其内容与评论。
 * 3. 导入导出：导出设置 + 黑名单 JSON；导入同时兼容「知乎修改器」(zhihu-custom) 的导出格式。
 * 4. 样式放 document-start；黑名单用 GM 存储（跨 www / zhuanlan 共享），无 GM 时退回 localStorage。
 */
(() => {
  'use strict';

  const STYLE_ID = 'zhihu-clean-style';
  const ROOT_ID = 'zc-root';
  const STORE_KEY = 'zhihu-clean-state-v1';
  const VERSION = '2.4.8';
  const THEME_MODES = ['auto', 'light', 'dark'];
  const DEFAULT_SETTINGS = {
    showBlockButton: true,
    hideBlockedContent: true,
    hideBlockedComments: true,
    unlockCopy: true,
    foldLongAnswers: true,
    themeMode: 'auto',
  };

  const CSS = `
/* ============================================================
 * 1. 左右侧栏
 * ============================================================ */
#root aside,
#root [data-zc-sidebar="1"] {
  display: none !important;
}

#root [data-zc-center-row="1"] {
  justify-content: center !important;
}

/* ============================================================
 * 2. 主容器与内容槽重新居中
 * ============================================================ */
#root main.App-main {
  margin-left: auto !important;
  margin-right: auto !important;
}

#root main.App-main > div,
#root main.App-main > div > div {
  margin-left: auto !important;
  margin-right: auto !important;
}

/* ============================================================
 * 2.1 搜索页：去掉右侧栏后，结果列居中，精简搜索标签，两份标签栏都与结果列对齐
 * --zc-search-left：结果列在视口中的 left（用于限制标签栏最大宽度）
 * --zc-search-width：结果列实际宽度（主标签栏与页头克隆行均与结果列等宽对齐）
 * --zc-search-main-tab-left：main 里主标签栏 inner 需要的 margin-left（相对 .SearchTabs）
 * --zc-search-hdr-tab-left：滚动后页头克隆标签栏 inner 需要的 margin-left（相对克隆 .SearchTabs）
 * --zc-search-hdr-row-width：滚动后页头克隆行实际宽度（默认贴合结果列宽，窄屏不超过视口右缘）
 * 以上全部由 alignSearchTabs() 按实际布局写入，值不变时不写样式。
 * 注意：知乎未登录/新版页头是 body 下的 header.AppHeader（不在 #root 里），
 * 登录态页头是 #root 里的 header.LeanAppHeaderBar，两者统一按 .PageHeader > .SearchTabs 处理。
 * ============================================================ */
#root main.App-main:has(.SearchMain) .Search-container > div:has(.SearchMain) {
  margin-left: auto !important;
  margin-right: auto !important;
}

/* 新版搜索页：.Search-container 是 1032px 宽（含左右 16px 内边距）的 flex 行，
 * 直接子项为 694px 的 .SearchMain 和一个 296px 右栏 div（“大家都在搜”等，
 * 不是 aside，旧的 #root aside 规则管不到它）。隐藏右栏后把容器收成 fit-content
 * 并去掉 .SearchMain 的 margin-right:10px，704px 内容区才真正居中。 */
#root .Search-container:has(.SearchMain) {
  width: fit-content !important;
  max-width: 100% !important;
  margin-left: auto !important;
  margin-right: auto !important;
}

#root .Search-container:has(.SearchMain) > .SearchMain,
#root .Search-container:has(.SearchMain) > div:has(.SearchMain) {
  margin-right: 0 !important;
}

#root .Search-container:has(.SearchMain) > .SearchMain ~ div,
#root .Search-container:has(.SearchMain) > div:has(.SearchMain) ~ div {
  display: none !important;
}

/* 搜索页精简标签：隐藏 论文 / AI 搜索 / 盐选内容 / 电子书 / 圈子 / 视频 / 想法，
 * 保留 综合 / 用户 / 专栏 / 话题；若用户直接打开了某隐藏标签页，保留该激活项可见。 */
.SearchTabs .Tabs > :is(span, li):has(
  a:not(.is-active):is(
    [href$="type=scholar"], [href*="type=scholar&"],
    [href$="type=zhida"], [href*="type=zhida&"],
    [href$="type=km_general"], [href*="type=km_general&"],
    [href$="type=publication"], [href*="type=publication&"],
    [href$="type=ring"], [href*="type=ring&"],
    [href$="type=zvideo"], [href*="type=zvideo&"],
    [href$="type=pin"], [href*="type=pin&"]
  )
) {
  display: none !important;
}

/* 搜索页实际可见的标签栏在 .SearchMain 上方（.SearchTabs 外层 944px 槽）。
 * 从首页 SPA 进入搜索页时，知乎会多包一层过渡容器（Hi4.../lVv...），
 * 使原本靠 main.App-main > div > div 居中的规则失效，标签栏因此左移 160px；
 * 这里直接按结构关系选中 .SearchTabs 的直接父级并居中，不依赖 DOM 深度。 */
#root main.App-main:has(.SearchMain) div:has(> .SearchTabs) {
  margin-left: auto !important;
  margin-right: auto !important;
}

/* 主标签栏（结果上方的 .SearchTabs SearchTab-bottomShadow）：与结果列等宽对齐，
 * 精简标签后左侧保留核心标签，右侧「筛选」按钮依然贴齐结果列右边缘。 */
#root main.App-main:has(.SearchMain) .SearchTabs-inner {
  width: var(--zc-search-width, 704px) !important;
  max-width: calc(100vw - var(--zc-search-left, 0px) - 16px) !important;
  margin-left: var(--zc-search-main-tab-left, 0px) !important;
  margin-right: 0 !important;
  overflow-x: auto !important;
  overflow-y: hidden !important;
  scrollbar-width: none !important;
}

#root main.App-main:has(.SearchMain) .SearchTabs-actions {
  width: 100% !important;
  justify-content: space-between !important;
}

#root main.App-main:has(.SearchMain) .SearchTabs-inner::-webkit-scrollbar {
  display: none !important;
}

/* 登录态页头（header.LeanAppHeaderBar）：让 .PageHeader 外层从知乎 logo 右侧（120px）
 * 铺满到页头右缘，避免遮挡左侧知乎 logo，也避免旧的 width:0 / width:max-content
 * 规则把搜索框挤到标签上；行内对齐统一交给下方 .SearchTabs-inner。 */
#root header.LeanAppHeaderBar div:has(> div > .PageHeader > .SearchTabs),
header.LeanAppHeaderBar div:has(> div > .PageHeader > .SearchTabs) {
  left: 120px !important;
  right: 0 !important;
  width: auto !important;
}

#root header.LeanAppHeaderBar .PageHeader > .SearchTabs,
header.LeanAppHeaderBar .PageHeader > .SearchTabs,
header.AppHeader .PageHeader > .SearchTabs {
  width: 100% !important;
}

/* 滚动后出现在页头（header.AppHeader / header.LeanAppHeaderBar > ... > .PageHeader）的克隆标签栏：
 * 整行与结果列左右对齐（左侧核心标签，右侧搜索框与可见头像/登录按钮），
 * 标签与搜索框之间始终保留间距；窄屏时只有标签区横向滚动，不会挤掉搜索框。 */
#root header.LeanAppHeaderBar .PageHeader > .SearchTabs > .SearchTabs-inner,
header.AppHeader .PageHeader > .SearchTabs > .SearchTabs-inner,
header.LeanAppHeaderBar .PageHeader > .SearchTabs > .SearchTabs-inner {
  display: flex !important;
  align-items: center !important;
  gap: 16px !important;
  width: var(--zc-search-hdr-row-width, 704px) !important;
  max-width: none !important;
  margin-left: var(--zc-search-hdr-tab-left, 16px) !important;
  margin-right: 0 !important;
  overflow: visible !important;
  justify-content: flex-start !important;
}

#root header.LeanAppHeaderBar .PageHeader > .SearchTabs .SearchTabs-actions,
header.AppHeader .PageHeader > .SearchTabs .SearchTabs-actions,
header.LeanAppHeaderBar .PageHeader > .SearchTabs .SearchTabs-actions {
  flex: 0 1 auto !important;
  min-width: 0 !important;
  overflow-x: auto !important;
  overflow-y: hidden !important;
  scrollbar-width: none !important;
}

#root header.LeanAppHeaderBar .PageHeader > .SearchTabs .SearchTabs-actions::-webkit-scrollbar,
header.AppHeader .PageHeader > .SearchTabs .SearchTabs-actions::-webkit-scrollbar,
header.LeanAppHeaderBar .PageHeader > .SearchTabs .SearchTabs-actions::-webkit-scrollbar {
  display: none !important;
}

#root header.LeanAppHeaderBar .PageHeader > .SearchTabs .SearchTabs-actions > .Tabs,
header.AppHeader .PageHeader > .SearchTabs .SearchTabs-actions > .Tabs,
header.LeanAppHeaderBar .PageHeader > .SearchTabs .SearchTabs-actions > .Tabs {
  width: max-content !important;
  flex: none !important;
  white-space: nowrap !important;
}

#root header.LeanAppHeaderBar .PageHeader > .SearchTabs [class*="SearchTabs-searchBarCont"],
header.AppHeader .PageHeader > .SearchTabs [class*="SearchTabs-searchBarCont"],
header.LeanAppHeaderBar .PageHeader > .SearchTabs [class*="SearchTabs-searchBarCont"] {
  flex: 0 0 auto !important;
  margin-left: auto !important;
}

#root header.LeanAppHeaderBar .PageHeader > .SearchTabs .SearchTabs-profile,
header.AppHeader .PageHeader > .SearchTabs .SearchTabs-profile,
header.LeanAppHeaderBar .PageHeader > .SearchTabs .SearchTabs-profile {
  flex: 0 0 auto !important;
}

#root header.LeanAppHeaderBar .PageHeader > .SearchTabs .SearchTabs-profile[data-zc-empty="1"],
header.AppHeader .PageHeader > .SearchTabs .SearchTabs-profile[data-zc-empty="1"],
header.LeanAppHeaderBar .PageHeader > .SearchTabs .SearchTabs-profile[data-zc-empty="1"] {
  display: none !important;
}

/* ============================================================
 * 2.2 个人主页：保持知乎原来的内容宽度（820px 槽 + 704px 内容列），
 * 头图和动态卡片自然共用同一条中线，不再拉宽到 1000px。
 * ============================================================ */

/* ============================================================
 * 3. 首页 / 关注 / 推荐 / 热榜
 * ============================================================ */
.Topstory-container {
  width: 100% !important;
  max-width: 100% !important;
  justify-content: center !important;
}

.Topstory-container > :not(.Topstory-mainColumn) {
  display: none !important;
}

.Topstory-container > .Topstory-mainColumn {
  margin-left: auto !important;
  margin-right: auto !important;
  max-width: 100% !important;
}

/* ============================================================
 * 4. 推荐 / 关注顶部的“分享此刻的想法”发布框
 * ============================================================ */
#root .WriteArea {
  display: none !important;
}

/* ============================================================
 * 5. 右下角看山入口（保留“回到顶部”）
 * ============================================================ */
.KanshanCornerButton,
.CornerButtons .CornerAnimayedFlex--kanshanEntry,
.CornerButtons .CornerAnimayedFlex:has(.KanshanCornerButton) {
  display: none !important;
}

/* ============================================================
 * 6. 问题页：隐藏右侧栏后，把整页（标题区 + 704px 回答列）收回
 * 820px 内容槽并整体居中，避免回答列仍贴在 1140px 容器左侧而偏左
 * ============================================================ */
.Question-sideColumn {
  display: none !important;
}

#root main.App-main:has(.QuestionPage) .QuestionPage {
  width: 820px !important;
  max-width: 100% !important;
  margin-left: auto !important;
  margin-right: auto !important;
}

/* ============================================================
 * 7. 专栏文章（zhuanlan.zhihu.com）
 * ============================================================ */
#root main.App-main:has(.Post-content) .Post-content > div:has(.Post-Main) {
  justify-content: center !important;
}

#root main.App-main:has(.Post-content) .Post-content > div:has(.Post-Main) > div:not(:has(.Post-Main)) {
  display: none !important;
}

/* ============================================================
 * 7.1 解除知乎复制限制：允许选中正文文字，并由脚本接管复制内容
 * ============================================================ */
html.zc-unlock-copy #root,
html.zc-unlock-copy #root * {
  -webkit-user-select: text !important;
  user-select: text !important;
  -webkit-touch-callout: default !important;
}

/* ============================================================
 * 7.2 折叠过长的回答 / 专栏文章：限高 520px，底部渐隐 + 右侧悬浮按钮 + 正文底部展开/收起组件
 * ============================================================ */
/* 去掉知乎官方的「收起 / 阅读全文」折叠逻辑：问题页回答只保留脚本自己的折叠按钮 */
.Question-mainColumn .RichContent .ContentItem-rightButton,
.Question-mainColumn .RichContent .ContentItem-expandButton,
.Question-mainColumn .RichContent [data-content-toggle-placement],
.Question-mainColumn .RichContent .RichContent-rightButtonContainer {
  display: none !important;
}

/* 中和官方折叠按钮的负边距占位，避免把下方操作栏拉高 32px 盖住脚本按钮下半部分 */
.Question-mainColumn .RichContent [data-content-toggle-gap] {
  display: none !important;
  margin-top: 0 !important;
}

.Question-mainColumn .RichContent.is-collapsed {
  cursor: auto !important;
  overflow: visible !important;
}

/* 覆盖官方折叠类与内联 max-height（如 style="max-height: 400px"），防止展开后仍被锁在 400px */
.Question-mainColumn .List-item:not(.zc-fold-collapsed) .RichContent .RichContent-inner,
.Question-mainColumn .RichContent .RichContent-inner--collapsed,
.Post-Main:not(.zc-fold-collapsed) .Post-RichText {
  max-height: none !important;
  -webkit-mask-image: none !important;
  mask-image: none !important;
}

.Question-mainColumn .List-item.zc-fold-collapsed .RichContent-inner,
.Post-Main.zc-fold-collapsed .Post-RichText {
  max-height: 520px !important;
  overflow: hidden !important;
  -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 96px), transparent 100%) !important;
  mask-image: linear-gradient(to bottom, #000 calc(100% - 96px), transparent 100%) !important;
}

/* 圆形悬浮按钮：独立于正文，固定在右侧空白区，随滚动始终可见 */
.zc-fold-fab {
  position: fixed;
  top: 50%;
  left: auto;
  z-index: 900;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 42px;
  padding: 0;
  border: 1px solid #dfe3e8;
  border-radius: 50%;
  background: rgba(255, 255, 255, .94);
  color: #1772f6;
  box-shadow: 0 4px 16px rgba(15, 23, 42, .14);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
  cursor: pointer;
  appearance: none;
  transform: translateY(-50%);
  transition: background .15s, border-color .15s, color .15s, box-shadow .15s;
}

.zc-fold-fab[hidden] {
  display: none !important;
}

.zc-fold-fab:hover {
  border-color: #b8d3fb;
  background: #f3f8ff;
}

.zc-fold-icon {
  flex: none;
  display: block;
  transition: transform .15s;
}

/* 正文底部原有的胶囊展开/收起组件，与右侧圆形悬浮按钮并存 */
.zc-fold-bar {
  display: flex;
  justify-content: center;
  align-items: center;
  position: relative;
  z-index: 1;
  margin: 12px 0 14px;
  clear: both;
}

.zc-fold-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border: 1px solid #dfe3e8;
  border-radius: 999px;
  background: #fff;
  color: #1772f6;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  appearance: none;
  box-shadow: 0 2px 8px rgba(15, 23, 42, .06);
  transition: background .15s, border-color .15s, color .15s, box-shadow .15s;
}

.zc-fold-toggle:hover {
  border-color: #b8d3fb;
  background: #f3f8ff;
}

.zc-fold-label {
  display: inline-block;
  line-height: 1;
}

/* ============================================================
 * 8. 黑名单隐藏 / 顶栏红点
 * ============================================================ */
[data-zc-content-hidden="1"],
[data-zc-comment-hidden="1"],
[data-zc-header-badge="1"],
header .app-header-badge {
  display: none !important;
}

/* ============================================================
 * 9. 作者旁的「屏蔽」按钮
 * ============================================================ */
.zc-block-btn {
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  height: 20px !important;
  line-height: 1 !important;
  padding: 0 7px !important;
  margin: 0 0 0 6px !important;
  border: 1px solid #dfe3e8 !important;
  border-radius: 999px !important;
  background: #fff !important;
  color: #8590a6 !important;
  font-family: inherit !important;
  font-size: 11px !important;
  font-weight: 500 !important;
  white-space: nowrap !important;
  vertical-align: middle !important;
  flex: none !important;
  cursor: pointer !important;
  appearance: none !important;
  box-shadow: none !important;
  transition: color .15s, border-color .15s, background .15s !important;
}

.zc-block-btn:hover {
  color: #d14343 !important;
  border-color: rgba(209, 67, 67, .45) !important;
  background: #fff5f5 !important;
}

.zc-block-btn.is-blocked {
  color: #d14343 !important;
  border-color: rgba(209, 67, 67, .35) !important;
  background: #fff5f5 !important;
}

.zc-block-btn.is-blocked:hover {
  color: #fff !important;
  background: #d14343 !important;
  border-color: #d14343 !important;
}

.zc-block-btn--comment {
  height: 18px !important;
  padding: 0 6px !important;
  margin-left: 5px !important;
  font-size: 10px !important;
}

.zc-block-btn--profile {
  height: 34px !important;
  padding: 0 14px !important;
  margin-left: 8px !important;
  border-radius: 999px !important;
  font-size: 13px !important;
}

.zc-block-btn--action {
  height: 32px !important;
  padding: 0 8px !important;
  margin: 0 12px 0 0 !important;
  border-color: transparent !important;
  border-radius: 999px !important;
  background: transparent !important;
  color: #8590a6 !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}

.zc-block-btn--action:hover {
  color: #d14343 !important;
  border-color: transparent !important;
  background: #fff1f1 !important;
}

.zc-block-btn--action.is-blocked {
  color: #d14343 !important;
  border-color: transparent !important;
  background: #fff5f5 !important;
}

.zc-block-btn--action.is-blocked:hover {
  color: #fff !important;
  background: #d14343 !important;
}

.zc-block-btn:disabled {
  opacity: .55 !important;
  cursor: wait !important;
}

/* ============================================================
 * 10. 悬浮入口 / 设置面板 / Toast
 * ============================================================ */
#zc-root {
  --zc-blue: #1772f6;
  --zc-text: #1f2329;
  --zc-muted: #8590a6;
  --zc-border: #ebedf0;
  --zc-danger: #d14343;
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  pointer-events: none;
  color: var(--zc-text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-size: 14px;
  line-height: 1.5;
  text-align: left;
  -webkit-font-smoothing: antialiased;
}

#zc-root *,
#zc-root *::before,
#zc-root *::after {
  box-sizing: border-box;
}

#zc-root [hidden] {
  display: none !important;
}

#zc-root button,
#zc-root input {
  font-family: inherit;
}

.zc-fab {
  position: fixed;
  left: 18px;
  bottom: 18px;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid rgba(31, 35, 41, .1);
  border-radius: 999px;
  background: rgba(255, 255, 255, .94);
  color: #646a73;
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  pointer-events: auto;
  opacity: .78;
  box-shadow: 0 4px 16px rgba(31, 35, 41, .12);
  backdrop-filter: blur(8px);
  transition: opacity .15s, color .15s, border-color .15s, transform .15s, box-shadow .15s;
}

.zc-fab:hover {
  opacity: 1;
  color: var(--zc-blue);
  border-color: rgba(23, 114, 246, .35);
  transform: translateY(-1px);
  box-shadow: 0 6px 20px rgba(31, 35, 41, .16);
}

.zc-fab svg {
  display: block;
  flex: none;
}

.zc-fab-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: #feecec;
  color: var(--zc-danger);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
}

.zc-overlay {
  position: fixed;
  inset: 0;
  z-index: 2;
  display: none;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(15, 23, 42, .45);
  backdrop-filter: blur(3px);
  pointer-events: auto;
}

.zc-overlay.is-open {
  display: flex;
}

.zc-panel {
  display: flex;
  flex-direction: column;
  width: min(680px, 100%);
  max-height: min(84vh, 760px);
  overflow: hidden;
  border: 1px solid rgba(15, 23, 42, .06);
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 24px 64px rgba(15, 23, 42, .28);
}

.zc-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 22px 14px;
  border-bottom: 1px solid #f0f1f3;
}

.zc-title {
  color: var(--zc-text);
  font-size: 17px;
  font-weight: 600;
  line-height: 1.3;
}

.zc-sub {
  margin-top: 3px;
  color: var(--zc-muted);
  font-size: 12px;
}

.zc-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #8590a6;
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
  transition: background .15s, color .15s;
}

.zc-icon-btn:hover {
  background: #f4f5f7;
  color: var(--zc-text);
}

.zc-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 22px 18px;
  overflow-y: auto;
}

.zc-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.zc-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border: 1px solid #dcdfe6;
  border-radius: 8px;
  background: #fff;
  color: var(--zc-text);
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: color .15s, border-color .15s, background .15s;
}

.zc-btn:hover {
  color: var(--zc-blue);
  border-color: var(--zc-blue);
  background: #f5f9ff;
}

.zc-btn:disabled {
  opacity: .55;
  cursor: wait;
}

.zc-btn--primary {
  color: #fff;
  border-color: var(--zc-blue);
  background: var(--zc-blue);
}

.zc-btn--primary:hover {
  color: #fff;
  border-color: #0e63db;
  background: #0e63db;
}

.zc-btn--danger {
  margin-left: auto;
  color: var(--zc-danger);
  border-color: rgba(209, 67, 67, .3);
}

.zc-btn--danger:hover {
  color: #fff;
  border-color: var(--zc-danger);
  background: var(--zc-danger);
}

.zc-progress {
  min-height: 18px;
  color: var(--zc-muted);
  font-size: 12px;
  line-height: 18px;
}

.zc-theme-row {
  display: flex;
  align-items: center;
  gap: 10px;
  color: #4e5969;
  font-size: 12px;
}

.zc-theme-label {
  flex: none;
  color: var(--zc-muted);
}

.zc-select {
  height: 32px;
  padding: 0 8px;
  border: 1px solid #dcdfe6;
  border-radius: 8px;
  background: #fff;
  color: var(--zc-text);
  font-family: inherit;
  font-size: 13px;
  outline: none;
  cursor: pointer;
  transition: border-color .15s, box-shadow .15s;
}

.zc-select:focus {
  border-color: var(--zc-blue);
  box-shadow: 0 0 0 2px rgba(23, 114, 246, .12);
}

.zc-settings {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.zc-settings .zc-switch:last-child:nth-child(odd) {
  grid-column: 1 / -1;
}

.zc-switch {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 9px 10px;
  border: 1px solid #eef0f3;
  border-radius: 10px;
  background: #fafbfc;
  color: #4e5969;
  font-size: 12px;
  line-height: 1.35;
  cursor: pointer;
  user-select: none;
}

.zc-switch input {
  flex: none;
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--zc-blue);
  cursor: pointer;
}

.zc-search-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}

.zc-search {
  flex: 1 1 auto;
  min-width: 0;
  height: 34px;
  padding: 0 10px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #fff;
  color: var(--zc-text);
  font-size: 13px;
  outline: none;
  transition: border-color .15s, box-shadow .15s;
}

.zc-search:focus {
  border-color: var(--zc-blue);
  box-shadow: 0 0 0 2px rgba(23, 114, 246, .12);
}

.zc-total {
  flex: none;
  color: var(--zc-muted);
  font-size: 12px;
  white-space: nowrap;
}

.zc-list {
  display: flex;
  flex-direction: column;
  min-height: 60px;
  overflow: hidden;
  border: 1px solid #eef0f3;
  border-radius: 10px;
  background: #fff;
}

.zc-user {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 38px;
  padding: 7px 10px;
  border-top: 1px solid #f3f4f6;
}

.zc-user:first-child {
  border-top: 0;
}

.zc-user:hover {
  background: #fafbfc;
}

.zc-user-name {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--zc-text);
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zc-user-name:hover {
  color: var(--zc-blue);
}

.zc-src {
  flex: none;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 18px;
}

.zc-src--zhihu {
  background: #eef5ff;
  color: var(--zc-blue);
}

.zc-src--local {
  background: #fff4e5;
  color: #b45309;
}

.zc-user-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 24px;
  height: 24px;
  margin-left: auto;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #9aa1ac;
  font-size: 17px;
  line-height: 1;
  cursor: pointer;
  transition: color .15s, background .15s;
}

.zc-user-remove:hover {
  color: var(--zc-danger);
  background: #fff1f1;
}

.zc-empty {
  padding: 24px 16px;
  color: #9aa1ac;
  font-size: 13px;
  line-height: 1.7;
  text-align: center;
}

.zc-note {
  min-height: 0;
  color: #9aa1ac;
  font-size: 12px;
  text-align: center;
}

.zc-note:empty {
  display: none;
}

.zc-hint {
  color: #9aa1ac;
  font-size: 12px;
  line-height: 1.65;
}

.zc-toast {
  position: fixed;
  top: 20px;
  left: 50%;
  z-index: 3;
  max-width: 80vw;
  padding: 9px 16px;
  border-radius: 999px;
  background: rgba(31, 35, 41, .94);
  color: #fff;
  font-size: 13px;
  line-height: 1.4;
  text-align: center;
  opacity: 0;
  pointer-events: none;
  box-shadow: 0 6px 24px rgba(0, 0, 0, .18);
  transform: translate(-50%, -8px);
  transition: opacity .18s, transform .18s;
}

.zc-toast.is-show {
  opacity: 1;
  transform: translate(-50%, 0);
}

/* ============================================================
 * 11. 自动深浅主题：复用知乎原生 html[data-theme="dark"] 深色变量，
 * 只补知乎原生漏掉的顶栏 / 按钮，以及脚本自己的按钮和面板
 * ============================================================ */
html[data-theme="dark"] .skeleton {
  background-color: var(--MapUIFrame99A, #191b1f) !important;
}

html[data-theme="dark"] header.LeanAppHeaderBar,
html[data-theme="dark"] header.AppHeader {
  background-color: var(--MapUIFrame99A, #191b1f) !important;
  color: var(--MapText02A, #fff) !important;
}

html[data-theme="dark"] header.LeanAppHeaderBar :where(a, button),
html[data-theme="dark"] header.AppHeader :where(a, button) {
  color: var(--MapText03A, #c2c6cf) !important;
}

html[data-theme="dark"] header.LeanAppHeaderBar :where(a, button) :where(div, span, svg),
html[data-theme="dark"] header.AppHeader :where(a, button) :where(div, span, svg) {
  color: inherit !important;
}

html[data-theme="dark"] header.LeanAppHeaderBar nav a.is-active,
html[data-theme="dark"] header.LeanAppHeaderBar nav a[aria-current="page"],
html[data-theme="dark"] header.AppHeader nav a.is-active,
html[data-theme="dark"] header.AppHeader nav a[aria-current="page"] {
  color: var(--MapInfo, #558eff) !important;
}

html[data-theme="dark"] header.LeanAppHeaderBar nav a.is-active :where(div, span, svg),
html[data-theme="dark"] header.LeanAppHeaderBar nav a[aria-current="page"] :where(div, span, svg),
html[data-theme="dark"] header.AppHeader nav a.is-active :where(div, span, svg),
html[data-theme="dark"] header.AppHeader nav a[aria-current="page"] :where(div, span, svg) {
  color: inherit !important;
}

html[data-theme="dark"] .ProfileMain-tabsWrapper div:has(> button),
html[data-theme="dark"] .ProfileMain-header > div:has(> button) {
  background-image: none !important;
}

html[data-theme="dark"] .ProfileMain-tabsWrapper button,
html[data-theme="dark"] .ProfileMain-header > div:has(> button) > button {
  background-color: transparent !important;
  color: var(--MapText03A, #c2c6cf) !important;
}

html[data-theme="dark"] .ProfileMain-tabsWrapper button:hover,
html[data-theme="dark"] .ProfileMain-header > div:has(> button) > button:hover {
  background-color: rgba(255, 255, 255, .08) !important;
}

html[data-theme="dark"] .zc-block-btn {
  border-color: #3a3f47 !important;
  background: #282b30 !important;
  color: #adb0b7 !important;
}

html[data-theme="dark"] .zc-block-btn:hover {
  border-color: rgba(255, 123, 123, .5) !important;
  background: rgba(209, 67, 67, .15) !important;
  color: #ff8a8a !important;
}

html[data-theme="dark"] .zc-block-btn.is-blocked {
  border-color: rgba(255, 123, 123, .38) !important;
  background: rgba(209, 67, 67, .16) !important;
  color: #ff8a8a !important;
}

html[data-theme="dark"] .zc-block-btn.is-blocked:hover {
  border-color: #d95350 !important;
  background: #d95350 !important;
  color: #fff !important;
}

html[data-theme="dark"] .zc-block-btn--action {
  border-color: transparent !important;
  background: transparent !important;
  color: #9196a1 !important;
}

html[data-theme="dark"] .zc-block-btn--action:hover {
  border-color: transparent !important;
  background: rgba(209, 67, 67, .14) !important;
  color: #ff8a8a !important;
}

html[data-theme="dark"] .zc-block-btn--action.is-blocked {
  border-color: transparent !important;
  background: rgba(209, 67, 67, .14) !important;
  color: #ff8a8a !important;
}

html[data-theme="dark"] .zc-fold-fab {
  border-color: #3a3f48;
  background: rgba(37, 42, 49, .94);
  color: #7aa7ff;
  box-shadow: 0 4px 16px rgba(0, 0, 0, .42);
}

html[data-theme="dark"] .zc-fold-fab:hover {
  border-color: #4b6592;
  background: #2d333c;
}

html[data-theme="dark"] .zc-fold-toggle {
  border-color: #3a3f48;
  background: #252a31;
  color: #7aa7ff;
  box-shadow: 0 2px 8px rgba(0, 0, 0, .35);
}

html[data-theme="dark"] .zc-fold-toggle:hover {
  border-color: #4b6592;
  background: #2d333c;
}

html[data-theme="dark"] #zc-root {
  --zc-blue: #558eff;
  --zc-text: #e6e8eb;
  --zc-muted: #9196a1;
  --zc-border: #373a40;
  --zc-danger: #ff7b7b;
}

html[data-theme="dark"] .zc-fab {
  border-color: rgba(255, 255, 255, .12);
  background: rgba(33, 36, 41, .94);
  color: #c2c6cf;
  box-shadow: 0 4px 16px rgba(0, 0, 0, .35);
}

html[data-theme="dark"] .zc-fab:hover {
  border-color: rgba(85, 142, 255, .45);
  color: #8fb4ff;
  box-shadow: 0 6px 20px rgba(0, 0, 0, .45);
}

html[data-theme="dark"] .zc-fab-count {
  background: rgba(209, 67, 67, .22);
  color: #ff8a8a;
}

html[data-theme="dark"] .zc-panel {
  border-color: #373a40;
  background: #212429;
  box-shadow: 0 24px 64px rgba(0, 0, 0, .55);
}

html[data-theme="dark"] .zc-head {
  border-bottom-color: #30343a;
}

html[data-theme="dark"] .zc-icon-btn {
  color: #9196a1;
}

html[data-theme="dark"] .zc-icon-btn:hover {
  background: #2b3037;
  color: #e6e8eb;
}

html[data-theme="dark"] .zc-btn {
  border-color: #3a3f47;
  background: #282b30;
  color: #e6e8eb;
}

html[data-theme="dark"] .zc-btn:hover {
  border-color: #558eff;
  background: rgba(85, 142, 255, .12);
  color: #8fb4ff;
}

html[data-theme="dark"] .zc-btn--primary {
  border-color: #1772f6;
  background: #1772f6;
  color: #fff;
}

html[data-theme="dark"] .zc-btn--primary:hover {
  border-color: #1160d6;
  background: #1160d6;
  color: #fff;
}

html[data-theme="dark"] .zc-btn--danger {
  border-color: rgba(255, 123, 123, .35);
  color: #ff8a8a;
}

html[data-theme="dark"] .zc-btn--danger:hover {
  border-color: #d95350;
  background: #d95350;
  color: #fff;
}

html[data-theme="dark"] .zc-theme-row {
  color: #c2c6cf;
}

html[data-theme="dark"] .zc-select,
html[data-theme="dark"] .zc-search {
  border-color: #373a40;
  background: #191b1f;
  color: #e6e8eb;
}

html[data-theme="dark"] .zc-search::placeholder {
  color: #6f7682;
}

html[data-theme="dark"] .zc-switch {
  border-color: #2b3037;
  background: #191b1f;
  color: #c2c6cf;
}

html[data-theme="dark"] .zc-list {
  border-color: #30343a;
  background: #1b1e22;
}

html[data-theme="dark"] .zc-user {
  border-top-color: #2a2e35;
}

html[data-theme="dark"] .zc-user:hover {
  background: #252a31;
}

html[data-theme="dark"] .zc-user-remove {
  color: #9196a1;
}

html[data-theme="dark"] .zc-user-remove:hover {
  background: rgba(209, 67, 67, .16);
  color: #ff8a8a;
}

html[data-theme="dark"] .zc-src--zhihu {
  background: rgba(85, 142, 255, .16);
  color: #8fb4ff;
}

html[data-theme="dark"] .zc-src--local {
  background: rgba(245, 158, 11, .14);
  color: #f3b55a;
}

html[data-theme="dark"] .zc-empty,
html[data-theme="dark"] .zc-note,
html[data-theme="dark"] .zc-hint {
  color: #7f8794;
}

html[data-theme="dark"] .zc-toast {
  background: rgba(55, 58, 64, .96);
  color: #f2f3f5;
  box-shadow: 0 6px 24px rgba(0, 0, 0, .4);
}

@media (max-width: 560px) {
  .zc-overlay {
    padding: 12px;
  }

  .zc-head {
    padding: 15px 16px 12px;
  }

  .zc-body {
    padding: 12px 16px 14px;
  }

  .zc-settings {
    grid-template-columns: 1fr;
  }
}
`;

  /* ------------------------------------------------------------------ *
   * 状态
   * ------------------------------------------------------------------ */
  let state = {
    settings: { ...DEFAULT_SETTINGS },
    blockedUsers: [],
  };
  let tokenIndex = new Map();
  let idIndex = new Map();
  let scanTimer = 0;
  let booted = false;

  const ui = {
    root: null,
    overlay: null,
    fab: null,
    count: null,
    list: null,
    search: null,
    progress: null,
    total: null,
    note: null,
    toast: null,
    toastTimer: 0,
    file: null,
    theme: null,
    syncing: false,
    query: '',
  };

  /* ------------------------------------------------------------------ *
   * 基础工具
   * ------------------------------------------------------------------ */
  const stripZw = (value) => String(value == null ? '' : value).replace(/[\u200b-\u200d\uFEFF]/g, '').replace(/\s+/g, ' ').trim();

  const safeDecode = (value) => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };

  const keyOf = (user) => String((user && (user.urlToken || user.id)) || '').toLowerCase();

  const isSameUser = (a, b) => {
    if (!a || !b) return false;
    const tokenA = String(a.urlToken || '').toLowerCase();
    const tokenB = String(b.urlToken || '').toLowerCase();
    if (tokenA && tokenB && tokenA === tokenB) return true;
    const idA = String(a.id || '').toLowerCase();
    const idB = String(b.id || '').toLowerCase();
    return !!(idA && idB && idA === idB);
  };

  const tokenFromHref = (href) => {
    if (!href) return '';
    const matched = String(href).match(/\/(?:people|org)\/([^/?#]+)/);
    return matched ? safeDecode(matched[1]).trim() : '';
  };

  // 知乎不少链接（尤其评论区）用的是 32 位十六进制成员 id，而不是 url_token；
  // 拉黑接口 /api/v4/members/{url_token}/actions/block 只认 url_token，直接用 id 会 404。
  const isMemberHashId = (value) => /^[0-9a-f]{32}$/i.test(String(value || '').trim());

  const getXsrf = () => {
    const matched = document.cookie.match(/(?:^|;\s*)_xsrf=([^;]+)/);
    return matched ? safeDecode(matched[1]) : '';
  };

  const dateStamp = () => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  };

  const toast = (text, duration = 2200) => {
    if (!ui.toast) return;
    ui.toast.textContent = text;
    ui.toast.classList.add('is-show');
    clearTimeout(ui.toastTimer);
    ui.toastTimer = window.setTimeout(() => ui.toast.classList.remove('is-show'), duration);
  };

  const setProgress = (text) => {
    if (ui.progress) ui.progress.textContent = text || '';
  };

  const setAttr = (el, name, value) => {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  };

  const setHiddenAttr = (el, name, hide) => {
    if (hide) {
      if (el.getAttribute(name) !== '1') el.setAttribute(name, '1');
    } else if (el.hasAttribute(name)) {
      el.removeAttribute(name);
    }
  };

  /* ------------------------------------------------------------------ *
   * 主题
   * ------------------------------------------------------------------ */
  const normalizeThemeMode = (value) => (THEME_MODES.includes(value) ? value : 'auto');

  const prefersDarkScheme = () => {
    try {
      return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    } catch {
      return false;
    }
  };

  const resolveTheme = () => {
    const mode = normalizeThemeMode(state.settings.themeMode);
    if (mode === 'dark') return 'dark';
    if (mode === 'light') return 'light';
    return prefersDarkScheme() ? 'dark' : 'light';
  };

  const applyTheme = () => {
    const root = document.documentElement;
    if (!root) return;
    const theme = resolveTheme();
    if (root.getAttribute('data-theme') !== theme) root.setAttribute('data-theme', theme);
  };

  // 知乎的整页深色（含加载骨架、设置、私信、创作中心等）由服务端读取 themeApp cookie 后渲染；
  // 只在页面加载后改 html[data-theme] 无法更新部分由 CSS-in-JS 生成的组件，所以需要把 cookie 对齐并按需刷新一次。
  const NATIVE_THEME_COOKIE = 'themeApp';

  const readNativeThemeCookies = () => {
    const values = [];
    for (const part of String(document.cookie || '').split(';')) {
      const item = part.trim();
      if (item.startsWith(`${NATIVE_THEME_COOKIE}=`)) {
        values.push(item.slice(NATIVE_THEME_COOKIE.length + 1));
      }
    }
    return values;
  };

  const writeNativeThemeCookie = (theme) => {
    const expire = 'Max-Age=0; path=/';
    document.cookie = `${NATIVE_THEME_COOKIE}=; ${expire}`;
    document.cookie = `${NATIVE_THEME_COOKIE}=; ${expire}; domain=${location.hostname}`;
    document.cookie = `${NATIVE_THEME_COOKIE}=; ${expire}; domain=.zhihu.com`;
    document.cookie = `${NATIVE_THEME_COOKIE}=${theme}; Max-Age=31536000; path=/; domain=.zhihu.com; SameSite=Lax`;
  };

  const syncNativeThemeCookie = () => {
    if (!/(^|\.)zhihu\.com$/i.test(location.hostname)) return false;
    try {
      const desired = resolveTheme();
      const cookies = readNativeThemeCookies();
      if (cookies.length && cookies.every((value) => value === desired)) return false;
      if (desired === 'light' && (!cookies.length || cookies.every((value) => value === 'light' || value === 'auto'))) return false;
      writeNativeThemeCookie(desired);
      // 只有确认 cookie 真的写进去了才刷新，避免浏览器禁用 cookie 时死循环刷新
      const written = readNativeThemeCookies();
      return written.length > 0 && written.every((value) => value === desired);
    } catch {
      return false;
    }
  };

  const reloadForNativeTheme = (delay = 30) => {
    window.setTimeout(() => {
      try {
        location.reload();
      } catch {
        // 忽略
      }
    }, delay);
  };

  /* ------------------------------------------------------------------ *
   * 存储
   * ------------------------------------------------------------------ */
  const normalizeUser = (raw, fallbackSource = 'local') => {
    if (!raw || typeof raw !== 'object') return null;
    const urlToken = safeDecode(stripZw(raw.urlToken || raw.url_token || raw.token || ''));
    const id = stripZw(raw.id || raw.hashId || raw.uid || '');
    if (!urlToken && !id) return null;
    let source = raw.source === 'zhihu' || raw.source === 'local' ? raw.source : fallbackSource;
    if (source !== 'zhihu') source = 'local';
    return {
      id,
      urlToken,
      name: stripZw(raw.name || raw.title || '') || urlToken || id,
      source,
      tags: Array.isArray(raw.tags) ? raw.tags.map((tag) => stripZw(tag)).filter(Boolean) : [],
      addedAt: Number(raw.addedAt) || Date.now(),
    };
  };

  const rebuildIndex = () => {
    tokenIndex = new Map();
    idIndex = new Map();
    for (const user of state.blockedUsers) {
      if (!user) continue;
      if (user.urlToken) tokenIndex.set(user.urlToken.toLowerCase(), user);
      if (user.id) idIndex.set(user.id.toLowerCase(), user);
    }
  };

  const findBlocked = (urlToken, id) => {
    const tokenKey = String(urlToken || '').toLowerCase();
    if (tokenKey && tokenIndex.has(tokenKey)) return tokenIndex.get(tokenKey);
    const idKey = String(id || '').toLowerCase();
    if (idKey && idIndex.has(idKey)) return idIndex.get(idKey);
    return null;
  };

  const mergeUser = (incoming) => {
    const existing = findBlocked(incoming.urlToken, incoming.id);
    if (existing) {
      if (incoming.name) existing.name = incoming.name;
      if (!existing.id && incoming.id) existing.id = incoming.id;
      if (!existing.urlToken && incoming.urlToken) existing.urlToken = incoming.urlToken;
      if (incoming.source === 'zhihu') existing.source = 'zhihu';
      existing.tags = [...new Set([...(existing.tags || []), ...(incoming.tags || [])])];
      existing.addedAt = existing.addedAt || incoming.addedAt;
    } else {
      state.blockedUsers.unshift(incoming);
    }
    rebuildIndex();
  };

  const loadState = async () => {
    let raw = null;
    if (typeof GM_getValue === 'function') {
      try {
        raw = await GM_getValue(STORE_KEY, '');
      } catch {
        raw = null;
      }
    }
    if (!raw) {
      try {
        raw = localStorage.getItem(STORE_KEY);
      } catch {
        raw = null;
      }
    }
    let parsed = raw;
    if (typeof raw === 'string' && raw) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }
    }
    const settings = { ...DEFAULT_SETTINGS };
    const users = [];
    if (parsed && typeof parsed === 'object') {
      if (parsed.settings && typeof parsed.settings === 'object') {
        for (const key of Object.keys(DEFAULT_SETTINGS)) {
          if (key === 'themeMode') {
            if (THEME_MODES.includes(parsed.settings[key])) settings.themeMode = parsed.settings[key];
          } else if (typeof parsed.settings[key] === 'boolean') {
            settings[key] = parsed.settings[key];
          }
        }
      }
      if (Array.isArray(parsed.blockedUsers)) {
        for (const rawUser of parsed.blockedUsers) {
          const user = normalizeUser(rawUser, 'local');
          if (user) users.push(user);
        }
      }
    }
    state = { settings, blockedUsers: users };
    rebuildIndex();
  };

  const saveState = async () => {
    const raw = JSON.stringify(state);
    if (typeof GM_setValue === 'function') {
      try {
        await GM_setValue(STORE_KEY, raw);
        return;
      } catch {
        // 退回 localStorage
      }
    }
    try {
      localStorage.setItem(STORE_KEY, raw);
    } catch {
      // 忽略存储失败
    }
  };

  /* ------------------------------------------------------------------ *
   * 导入 / 导出
   * ------------------------------------------------------------------ */
  const exportObject = () => ({
    app: 'zhihu-clean',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: { ...state.settings },
    blockedUsers: state.blockedUsers.map((user) => ({
      id: user.id || '',
      urlToken: user.urlToken || '',
      name: user.name || '',
      source: user.source === 'zhihu' ? 'zhihu' : 'local',
      tags: [...(user.tags || [])],
      addedAt: user.addedAt || Date.now(),
    })),
  });

  const exportState = () => {
    const blob = new Blob([JSON.stringify(exportObject(), null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `zhihu-clean-backup-${dateStamp()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`已导出 ${state.blockedUsers.length} 位用户和当前设置`);
  };

  const importData = async (raw) => {
    let imported = [];
    let settingsPatch = {};
    let isOldConfig = false;

    const addEntry = (entry, fallbackSource) => {
      const user = normalizeUser(entry, fallbackSource);
      if (user) imported.push(user);
    };

    if (Array.isArray(raw)) {
      raw.forEach((entry) => addEntry(entry, 'local'));
    } else if (raw && typeof raw === 'object') {
      isOldConfig = raw.app !== 'zhihu-clean' && !raw.settings;
      if (raw.settings && typeof raw.settings === 'object') {
        for (const key of Object.keys(DEFAULT_SETTINGS)) {
          if (key === 'themeMode') {
            if (THEME_MODES.includes(raw.settings[key])) settingsPatch.themeMode = raw.settings[key];
          } else if (typeof raw.settings[key] === 'boolean') {
            settingsPatch[key] = raw.settings[key];
          }
        }
      }
      if (isOldConfig) {
        if (typeof raw.showBlockUser === 'boolean' || typeof raw.showBlockUserComment === 'boolean') {
          settingsPatch.showBlockButton = !!(raw.showBlockUser || raw.showBlockUserComment);
        }
        if (typeof raw.removeBlockUserContent === 'boolean') settingsPatch.hideBlockedContent = raw.removeBlockUserContent;
        if (typeof raw.removeBlockUserComment === 'boolean') settingsPatch.hideBlockedComments = raw.removeBlockUserComment;
        if (raw.theme === 2 || raw.theme === 'auto') settingsPatch.themeMode = 'auto';
        else if (raw.theme === 1 || raw.theme === 'dark') settingsPatch.themeMode = 'dark';
        else if (raw.theme === 0 || raw.theme === 'light') settingsPatch.themeMode = 'light';
      }
      if (Array.isArray(raw.blockedUsers)) raw.blockedUsers.forEach((entry) => addEntry(entry, 'zhihu'));
      if (Array.isArray(raw.localBlockedUsers)) raw.localBlockedUsers.forEach((entry) => addEntry(entry, 'local'));
    }

    if (!imported.length && !Object.keys(settingsPatch).length) {
      throw new Error('empty-import');
    }

    const before = state.blockedUsers.length;
    Object.assign(state.settings, settingsPatch);
    imported.forEach((user) => mergeUser(user));
    rebuildIndex();
    applyTheme();
    applyCopyUnlock();
    await saveState();
    renderPanel();
    updateFab();
    scanPage();
    const added = Math.max(0, state.blockedUsers.length - before);
    return { added, total: state.blockedUsers.length, settings: Object.keys(settingsPatch).length };
  };

  const importFromFile = async (file) => {
    try {
      let text = await file.text();
      text = text.replace(/^\uFEFF/, '').trim();
      const raw = JSON.parse(text);
      const result = await importData(raw);
      if (result.added > 0) {
        toast(`已导入 ${result.added} 位用户，黑名单共 ${result.total} 人`);
      } else if (result.settings > 0) {
        toast('已导入设置');
      } else {
        toast(`已合并，黑名单共 ${result.total} 人`);
      }
    } catch (error) {
      console.error('[zhihu-clean] import failed', error);
      toast('导入失败：不是有效的备份文件');
    }
  };

  /* ------------------------------------------------------------------ *
   * 知乎接口
   * ------------------------------------------------------------------ */
  const blockUrl = (user) => `https://www.zhihu.com/api/v4/members/${encodeURIComponent(user.urlToken || user.id)}/actions/block`;

  const isBlockListFullText = (text) => /(黑名单|屏蔽).*(上限|数量|已满|最多)|limit|maximum|too many/i.test(text);

  const afterUsersChanged = async () => {
    rebuildIndex();
    await saveState();
    updateFab();
    renderPanel();
    scanPage();
  };

  const resolveMemberByHashId = async (user) => {
    if (location.hostname !== 'www.zhihu.com') return user;
    const candidate = user.id || (isMemberHashId(user.urlToken) ? user.urlToken : '');
    if (!candidate) return user;
    try {
      const response = await fetch(`https://www.zhihu.com/api/v4/members/${encodeURIComponent(candidate)}`, {
        credentials: 'include',
        headers: { 'x-requested-with': 'XMLHttpRequest' },
      });
      if (!response.ok) return user;
      const json = await response.json();
      if (!json) return user;
      const resolvedToken = stripZw(json.url_token || '');
      return {
        ...user,
        urlToken: resolvedToken || user.urlToken || '',
        id: user.id || stripZw(json.id || '') || candidate,
        name: user.name || stripZw(json.name || ''),
      };
    } catch {
      return user;
    }
  };

  const addBlockFlow = async (user) => {
    let cleanUser = { urlToken: user.urlToken || '', id: user.id || '', name: stripZw(user.name || '') || user.urlToken || user.id || '' };
    const hasHashToken = isMemberHashId(cleanUser.urlToken);
    if (location.hostname === 'www.zhihu.com' && (!cleanUser.urlToken || hasHashToken) && (cleanUser.id || hasHashToken)) {
      cleanUser = await resolveMemberByHashId(cleanUser);
    }
    if (!cleanUser.urlToken && !cleanUser.id) {
      toast('缺少用户信息，无法屏蔽');
      return false;
    }
    if (location.hostname === 'www.zhihu.com' && (!cleanUser.urlToken || isMemberHashId(cleanUser.urlToken))) {
      if (cleanUser.id && isMemberHashId(cleanUser.id)) {
        toast('未能解析该用户的主页地址，请稍后重试');
      } else {
        toast('未能获取该用户的主页地址，请稍后重试');
      }
      return false;
    }
    let source = 'local';
    let note = '';
    if (location.hostname === 'www.zhihu.com') {
      let response;
      try {
        response = await fetch(blockUrl(cleanUser), {
          method: 'POST',
          credentials: 'include',
          headers: { 'x-xsrftoken': getXsrf(), 'x-requested-with': 'XMLHttpRequest' },
        });
      } catch {
        toast(`屏蔽失败：网络错误`);
        return false;
      }
      if (response.ok) {
        source = 'zhihu';
        note = `已屏蔽「${cleanUser.name}」`;
      } else {
        let text = '';
        try {
          text = await response.clone().text();
        } catch {
          text = '';
        }
        if (isBlockListFullText(text)) {
          source = 'local';
          note = `知乎黑名单已满，已把「${cleanUser.name}」加入本地黑名单`;
        } else {
          toast(`屏蔽失败（HTTP ${response.status}）`);
          return false;
        }
      }
    } else {
      note = `已把「${cleanUser.name}」加入本地黑名单（未同步知乎）`;
    }
    const next = normalizeUser({ ...cleanUser, source, addedAt: Date.now() }, source);
    mergeUser(next);
    await afterUsersChanged();
    toast(note);
    return true;
  };

  const unblockUser = async (user) => {
    if (!user) return false;
    const name = user.name || user.urlToken || user.id || '';
    if (!confirm(`解除对「${name}」的屏蔽？`)) return false;
    if (user.source === 'zhihu') {
      if (location.hostname !== 'www.zhihu.com') {
        toast('请在 www.zhihu.com 页面解除知乎官方屏蔽');
        return false;
      }
      if (!user.urlToken && !user.id) {
        toast('缺少用户标识，无法解除知乎屏蔽');
        return false;
      }
      let response;
      try {
        response = await fetch(blockUrl(user), {
          method: 'DELETE',
          credentials: 'include',
          headers: { 'x-xsrftoken': getXsrf(), 'x-requested-with': 'XMLHttpRequest' },
        });
      } catch {
        toast('解除失败：网络错误');
        return false;
      }
      if (!response.ok) {
        toast(`解除失败（HTTP ${response.status}）`);
        return false;
      }
    }
    state.blockedUsers = state.blockedUsers.filter((item) => !isSameUser(item, user));
    await afterUsersChanged();
    toast(`已解除对「${name}」的屏蔽`);
    return true;
  };

  const fetchBlockedPage = async (offset) => {
    const response = await fetch(`https://www.zhihu.com/api/v3/settings/blocked_users?offset=${offset}&limit=20`, {
      credentials: 'include',
      headers: { 'x-requested-with': 'XMLHttpRequest' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const json = await response.json();
    if (!json || !Array.isArray(json.data)) throw new Error('返回格式异常');
    return json;
  };

  const runPool = async (items, limit, worker) => {
    let cursor = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor;
        cursor += 1;
        await worker(items[index]);
      }
    });
    await Promise.all(runners);
  };

  const syncZhihuBlacklist = async () => {
    if (ui.syncing) return;
    if (location.hostname !== 'www.zhihu.com') {
      toast('请在 www.zhihu.com 页面同步知乎黑名单');
      return;
    }
    ui.syncing = true;
    setProgress('正在读取知乎黑名单…');
    renderPanel();
    try {
      const first = await fetchBlockedPage(0);
      const pageSize = first.data.length || 20;
      const total = Number(first.paging && first.paging.totals) || first.data.length;
      const results = first.data.slice();
      const offsets = [];
      for (let offset = pageSize; offset < total; offset += pageSize) offsets.push(offset);
      let finished = 1;
      const pages = Math.max(1, Math.ceil(total / pageSize));
      setProgress(`正在同步 ${Math.min(finished * pageSize, total)} / ${total} …`);
      await runPool(offsets, 5, async (offset) => {
        const page = await fetchBlockedPage(offset);
        results.push(...page.data);
        finished += 1;
        setProgress(`正在同步 ${Math.min(finished * pageSize, total)} / ${total} …（${finished}/${pages} 页）`);
      });

      const previousByKey = new Map(state.blockedUsers.map((user) => [keyOf(user), user]));
      const official = new Map();
      const now = Date.now();
      for (const item of results) {
        if (!item || (!item.url_token && !item.id)) continue;
        const user = normalizeUser({ id: item.id, urlToken: item.url_token, name: item.name, source: 'zhihu' }, 'zhihu');
        if (!user) continue;
        const previous = previousByKey.get(keyOf(user));
        if (previous) {
          user.tags = [...new Set([...(previous.tags || []), ...(user.tags || [])])];
          user.addedAt = previous.addedAt || now;
        }
        official.set(keyOf(user), user);
      }
      const locals = state.blockedUsers.filter((user) => user.source === 'local' && !official.has(keyOf(user)));
      state.blockedUsers = [...official.values(), ...locals];
      await afterUsersChanged();
      const summary = `同步完成：知乎 ${official.size} 人${locals.length ? `，本地 ${locals.length} 人` : ''}`;
      setProgress(summary);
      toast(`已同步知乎黑名单：${official.size} 人`);
    } catch (error) {
      console.error('[zhihu-clean] sync failed', error);
      const message = error && error.message ? error.message : '网络错误';
      setProgress(`同步失败：${message}`);
      toast('同步失败，黑名单未改动');
    } finally {
      ui.syncing = false;
      renderPanel();
    }
  };

  /* ------------------------------------------------------------------ *
   * 页面处理：作者信息、按钮、黑名单过滤
   * ------------------------------------------------------------------ */
  const authorFromAuthorInfo = (authorInfo, hashId) => {
    if (!authorInfo) return null;
    const metaName = authorInfo.querySelector('meta[itemprop="name"]');
    const metaUrl = authorInfo.querySelector('meta[itemprop="url"]');
    const name = stripZw((metaName && metaName.getAttribute('content')) || (authorInfo.querySelector('.AuthorInfo-name') && authorInfo.querySelector('.AuthorInfo-name').textContent) || '');
    const href = (metaUrl && metaUrl.getAttribute('content')) || (authorInfo.querySelector('a[href*="/people/"], a[href*="/org/"]') && authorInfo.querySelector('a[href*="/people/"], a[href*="/org/"]').getAttribute('href')) || '';
    const rawToken = tokenFromHref(href);
    const hashToken = isMemberHashId(rawToken);
    const urlToken = hashToken ? '' : rawToken;
    const id = hashId || (hashToken ? rawToken : '');
    if (!urlToken && !id) return null;
    return { urlToken, id, name: name || rawToken };
  };

  const authorFromLink = (link) => {
    if (!link) return null;
    const rawToken = tokenFromHref(link.getAttribute('href'));
    if (!rawToken) return null;
    if (isMemberHashId(rawToken)) {
      return { urlToken: '', id: rawToken, name: stripZw(link.textContent) || rawToken };
    }
    return { urlToken: rawToken, id: '', name: stripZw(link.textContent) || rawToken };
  };

  const getHashId = (root) => {
    try {
      const contentItem = root.matches('.ContentItem') ? root : root.querySelector('.ContentItem');
      const raw = contentItem && contentItem.getAttribute('data-za-extra-module');
      if (!raw) return '';
      const parsed = JSON.parse(raw);
      return (parsed && parsed.card && parsed.card.content && parsed.card.content.author_member_hash_id) || '';
    } catch {
      return '';
    }
  };

  const getContentAuthor = (root) => {
    const hashId = getHashId(root);
    if (root.matches('.TopstoryItem')) {
      const feedAuthor = authorFromAuthorInfo(root.querySelector('.FeedSource .AuthorInfo'), hashId);
      if (feedAuthor) return feedAuthor;
      const firstLineLink = root.querySelector('.FeedSource-firstline a[href*="/people/"], .FeedSource-firstline a[href*="/org/"]');
      const firstLineAuthor = authorFromLink(firstLineLink);
      if (firstLineAuthor) {
        firstLineAuthor.id = hashId;
        return firstLineAuthor;
      }
      const fallback = authorFromAuthorInfo(root.querySelector('.ContentItem .AuthorInfo'), hashId);
      if (fallback) return fallback;
      // 推荐流的卡片不显示作者栏，只能从 data-zop + data-za-extra-module 拿到作者名和 hash id。
      if (hashId) {
        try {
          const zop = JSON.parse((root.querySelector('.ContentItem') && root.querySelector('.ContentItem').getAttribute('data-zop')) || '{}');
          const zopName = stripZw(zop.authorName || '');
          return { urlToken: '', id: hashId, name: zopName || hashId };
        } catch {
          return { urlToken: '', id: hashId, name: hashId };
        }
      }
      return null;
    }
    if (root.matches('.Post-Main')) {
      return authorFromAuthorInfo(root.querySelector('.Post-Author .AuthorInfo'), hashId);
    }
    const contentItem = root.querySelector(':scope > div > .ContentItem, :scope > .ContentItem');
    const authorInfo = (contentItem && contentItem.querySelector('.ContentItem-meta > .AuthorInfo, .ContentItem-author .AuthorInfo, .AnswerItem-authorInfo')) || root.querySelector('.ContentItem-meta > .AuthorInfo');
    const author = authorFromAuthorInfo(authorInfo, hashId);
    if (author) return author;
    const link = contentItem && contentItem.querySelector('.ContentItem-meta a[href*="/people/"], a[href*="/people/"]');
    return authorFromLink(link);
  };

  const getBylineSpec = (root) => {
    if (root.matches('.TopstoryItem')) {
      const feedHead = root.querySelector('.FeedSource .AuthorInfo .AuthorInfo-head');
      if (feedHead) return { container: feedHead, mode: 'append' };
      const firstLine = root.querySelector('.FeedSource-firstline');
      if (firstLine) {
        const link = firstLine.querySelector('a[href*="/people/"], a[href*="/org/"]');
        const anchor = link && (link.closest('.UserLink') || link);
        if (anchor && anchor.parentElement) return { container: anchor.parentElement, mode: 'after', anchor };
      }
      const fallbackHead = root.querySelector('.ContentItem-meta > .AuthorInfo .AuthorInfo-head, .ContentItem-author .AuthorInfo .AuthorInfo-head');
      if (fallbackHead) return { container: fallbackHead, mode: 'append' };
      const actions = root.querySelector('.ContentItem-actions');
      if (actions) {
        return {
          container: actions,
          mode: 'beforeLast',
          anchor: actions.lastElementChild,
          buttonClass: 'zc-block-btn--action',
          addLabel: '屏蔽作者',
          blockedLabel: '已屏蔽作者',
        };
      }
      return null;
    }
    if (root.matches('.Post-Main')) {
      const postHead = root.querySelector('.Post-Author .AuthorInfo-head');
      return postHead ? { container: postHead, mode: 'append' } : null;
    }
    const answerHead = root.querySelector(':scope > div > .ContentItem > .ContentItem-meta > .AuthorInfo .AuthorInfo-head, :scope > .ContentItem > .ContentItem-meta > .AuthorInfo .AuthorInfo-head, .AnswerItem-authorInfo .AuthorInfo-head');
    return answerHead ? { container: answerHead, mode: 'append' } : null;
  };

  const setUserData = (button, user) => {
    button.dataset.zcBlock = '1';
    button.dataset.zcToken = user.urlToken || '';
    button.dataset.zcId = user.id || '';
    button.dataset.zcName = user.name || '';
  };

  const updateBlockButton = (button, user) => {
    const blocked = !!findBlocked(user.urlToken, user.id);
    const addLabel = button.dataset.zcAddLabel || '屏蔽';
    const blockedLabel = button.dataset.zcBlockedLabel || '已屏蔽';
    const label = blocked ? blockedLabel : addLabel;
    if (button.textContent !== label) button.textContent = label;
    if (button.classList.contains('is-blocked') !== blocked) button.classList.toggle('is-blocked', blocked);
    const aria = blocked ? `解除屏蔽 ${user.name || ''}` : `屏蔽 ${user.name || ''}`;
    if (button.getAttribute('aria-label') !== aria) button.setAttribute('aria-label', aria);
    const title = blocked ? '点击解除屏蔽' : `屏蔽 ${user.name || ''}`;
    if (button.title !== title) button.title = title;
  };

  const createBlockButton = (user, extraClass, addLabel, blockedLabel) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `zc-block-btn${extraClass ? ` ${extraClass}` : ''}`;
    if (addLabel) button.dataset.zcAddLabel = addLabel;
    if (blockedLabel) button.dataset.zcBlockedLabel = blockedLabel;
    setUserData(button, user);
    updateBlockButton(button, user);
    return button;
  };

  const placeBlockButton = (spec, user) => {
    let button = null;
    if (spec.mode === 'after') {
      const next = spec.anchor.nextElementSibling;
      if (next && next.matches('.zc-block-btn[data-zc-block]')) button = next;
    } else if (spec.mode === 'beforeLast') {
      const previous = spec.anchor && spec.anchor.previousElementSibling;
      if (previous && previous.matches('.zc-block-btn[data-zc-block]')) button = previous;
    } else {
      button = spec.container.querySelector(':scope > .zc-block-btn[data-zc-block]');
    }
    if (!button) {
      button = createBlockButton(user, spec.buttonClass, spec.addLabel, spec.blockedLabel);
      if (spec.mode === 'after') spec.anchor.insertAdjacentElement('afterend', button);
      else if (spec.mode === 'beforeLast' && spec.anchor) spec.container.insertBefore(button, spec.anchor);
      else spec.container.appendChild(button);
    }
    if (spec.addLabel) button.dataset.zcAddLabel = spec.addLabel;
    if (spec.blockedLabel) button.dataset.zcBlockedLabel = spec.blockedLabel;
    setUserData(button, user);
    updateBlockButton(button, user);
  };

  const decorateContentRoots = () => {
    const roots = document.querySelectorAll('.TopstoryItem, .Question-mainColumn .List-item, .Post-Main');
    for (const root of roots) {
      if (root.closest(`#${ROOT_ID}`)) continue;
      const author = getContentAuthor(root);
      if (!author) continue;
      const blocked = findBlocked(author.urlToken, author.id);
      const hide = !!(blocked && state.settings.hideBlockedContent);
      setHiddenAttr(root, 'data-zc-content-hidden', hide);
      if (hide || !state.settings.showBlockButton) continue;
      const spec = getBylineSpec(root);
      if (spec) placeBlockButton(spec, author);
    }
  };

  const findCommentRoot = (commentContent) => {
    let current = commentContent.parentElement;
    let best = current || commentContent;
    while (current && current.parentElement) {
      const parent = current.parentElement;
      if (parent.matches('body, #root, .Comments-container, .Modal, .Modal-wrapper')) break;
      if (parent.querySelectorAll('.CommentContent').length !== 1) break;
      best = parent;
      current = parent;
    }
    return best;
  };

  const findCommentAuthorLink = (root) => {
    const links = root.querySelectorAll('a[href*="/people/"], a[href*="/org/"]');
    for (const link of links) {
      if (stripZw(link.textContent) && tokenFromHref(link.getAttribute('href'))) return link;
    }
    return null;
  };

  const decorateComments = () => {
    const commentContents = document.querySelectorAll('.CommentContent');
    if (!commentContents.length) return;
    const seen = new Set();
    for (const commentContent of commentContents) {
      const root = findCommentRoot(commentContent);
      if (!root || seen.has(root)) continue;
      seen.add(root);
      const authorLink = findCommentAuthorLink(root);
      if (!authorLink) continue;
      const author = authorFromLink(authorLink);
      if (!author) continue;
      const blocked = findBlocked(author.urlToken, author.id);
      const hide = !!(blocked && state.settings.hideBlockedComments);
      setHiddenAttr(root, 'data-zc-comment-hidden', hide);
      if (hide || !state.settings.showBlockButton) continue;
      let button = authorLink.nextElementSibling;
      if (!button || !button.matches('.zc-block-btn[data-zc-block]')) {
        button = createBlockButton(author, 'zc-block-btn--comment');
        authorLink.insertAdjacentElement('afterend', button);
      }
      setUserData(button, author);
      updateBlockButton(button, author);
    }
  };

  const decorateProfile = () => {
    if (!state.settings.showBlockButton) return;
    const matched = location.pathname.match(/^\/people\/([^/]+)/);
    if (!matched) return;
    const urlToken = safeDecode(matched[1]);
    const nameNode = document.querySelector('.ProfileHeader-name');
    const user = { urlToken, id: '', name: stripZw(nameNode && nameNode.textContent) || urlToken };
    const groups = document.querySelectorAll('.MemberButtonGroup.ProfileButtonGroup, .MemberButtonGroup.ProfileMain-buttons');
    for (const group of groups) {
      if (!group.offsetParent) continue;
      if (stripZw(group.innerText).includes('编辑个人资料')) continue;
      let button = group.querySelector(':scope > .zc-block-btn[data-zc-block]');
      if (!button) {
        button = createBlockButton(user, 'zc-block-btn--profile');
        group.appendChild(button);
      }
      setUserData(button, user);
      updateBlockButton(button, user);
    }
  };

  const syncAllButtons = () => {
    const buttons = document.querySelectorAll('.zc-block-btn[data-zc-block]');
    for (const button of buttons) {
      updateBlockButton(button, {
        urlToken: button.dataset.zcToken || '',
        id: button.dataset.zcId || '',
        name: button.dataset.zcName || '',
      });
    }
  };

  const removeAllBlockButtons = () => {
    document.querySelectorAll('.zc-block-btn').forEach((button) => button.remove());
  };

  const isRedBackground = (value) => {
    const matched = String(value || '').match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (!matched) return false;
    const r = Number(matched[1]);
    const g = Number(matched[2]);
    const b = Number(matched[3]);
    return r >= 170 && r - g >= 70 && r - b >= 70 && g <= 140;
  };

  const cleanHeaderBadges = () => {
    const header = document.querySelector('header');
    if (!header) return;
    for (const el of header.querySelectorAll('div, span')) {
      if (el.closest(`#${ROOT_ID}`)) continue;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (rect.width > 44 || rect.height > 32) continue;
      const cls = String(el.className.baseVal ?? el.className ?? '');
      const text = stripZw(el.textContent);
      const style = getComputedStyle(el);
      const badgeClass = /(?:^|[\s_-])(badge|unread|reddot|red-dot|count)(?:$|[\s_-])/i.test(cls);
      const numericDot = el.children.length === 0 && (text === '' || text.length <= 3) && isRedBackground(style.backgroundColor);
      if (numericDot || (badgeClass && rect.width <= 36 && rect.height <= 24)) {
        setAttr(el, 'data-zc-header-badge', '1');
      }
    }
  };

  const TITLE_PREFIX = /^\s*[（(]\s*(?:\d+\+?\s*|[^()（）]*(?:消息|私信|通知|邀请|未读|messages?|notifications?|inbox)[^()（）]*)[）)]\s*/i;

  const cleanTitle = () => {
    let title = String(document.title || '');
    const original = title;
    while (TITLE_PREFIX.test(title)) title = title.replace(TITLE_PREFIX, '').trim();
    if (title && title !== original) document.title = title;
  };

  // 搜索页：把结果列位置与两份标签栏需要的左偏移/宽度写入 CSS 变量。
  // 登录态页头是 header.LeanAppHeaderBar，未登录/新版是 header.AppHeader，
  // 两者都按 .PageHeader > .SearchTabs 统一对齐结果列左右边缘；只写变化的变量，避免无意义样式写入。
  const alignSearchTabs = () => {
    const root = document.documentElement;
    if (!root) return;
    const setVar = (name, value) => {
      if (value === null) {
        if (root.style.getPropertyValue(name)) root.style.removeProperty(name);
        return;
      }
      if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
    };
    const px = (value) => `${Math.round(value * 100) / 100}px`;
    const main = document.querySelector('.SearchMain');
    if (!main) {
      setVar('--zc-search-left', null);
      setVar('--zc-search-width', null);
      setVar('--zc-search-main-tab-left', null);
      setVar('--zc-search-hdr-tab-left', null);
      setVar('--zc-search-hdr-row-width', null);
      return;
    }
    const rect = main.getBoundingClientRect();
    if (!rect.width) return;
    setVar('--zc-search-left', px(rect.left));
    setVar('--zc-search-width', px(rect.width));

    const mainTabs = main.closest('main') ? main.closest('main').querySelector('.SearchTabs') : document.querySelector('main .SearchTabs');
    if (mainTabs) setVar('--zc-search-main-tab-left', px(rect.left - mainTabs.getBoundingClientRect().left));
    else setVar('--zc-search-main-tab-left', null);

    // 滚动后页头克隆标签栏：整行（核心标签 + 页头搜索框 + 可见头像/登录）与结果列左右对齐。
    const headerTabs = document.querySelector('header.AppHeader .PageHeader > .SearchTabs')
      || document.querySelector('header.LeanAppHeaderBar .PageHeader > .SearchTabs');
    if (headerTabs) {
      const profile = headerTabs.querySelector('.SearchTabs-profile');
      if (profile) {
        // 登录态 LeanAppHeaderBar 下知乎自身把 .AppHeader-profileMenu 设为 display:none，
        // 同级还留有一个空的绝对定位提示锚点，导致空容器仍占间距与外边距、把搜索框往左顶；
        // 检查容器内是否存在未被隐藏的链接或按钮，无则隐藏占位。
        const isHiddenUpTo = (el, stop) => {
          for (let cur = el; cur && cur !== stop; cur = cur.parentElement) {
            const style = getComputedStyle(cur);
            if (style.display === 'none' || style.visibility === 'hidden') return true;
          }
          return false;
        };
        const hasVisibleControl = Array.from(profile.querySelectorAll('a, button')).some((el) => !isHiddenUpTo(el, profile));
        setHiddenAttr(profile, 'data-zc-empty', !hasVisibleControl);
      }
      const headerTabsLeft = headerTabs.getBoundingClientRect().left;
      const tabLeft = Math.max(0, rect.left - headerTabsLeft);
      const actualLeft = headerTabsLeft + tabLeft;
      setVar('--zc-search-hdr-tab-left', px(tabLeft));
      const maxRowWidth = Math.max(240, (document.documentElement.clientWidth || window.innerWidth) - actualLeft - 16);
      setVar('--zc-search-hdr-row-width', px(Math.min(rect.width, maxRowWidth)));
    } else {
      setVar('--zc-search-hdr-tab-left', null);
      setVar('--zc-search-hdr-row-width', null);
    }
  };

  // 最近浏览页 (/recent-viewed) 的右侧栏不是 <aside>，而是和列表并排的普通 flex 子项，
  // 且外层类名是 CSS-in-JS 哈希。按语义卡片反推右列与所在行，打标记后交给 CSS 隐藏并居中左列。
  const markRecentViewedLayout = () => {
    if (location.pathname !== '/recent-viewed' && !location.pathname.startsWith('/recent-viewed/')) return;
    const creator = document.querySelector('#root main .CreatorEntrance');
    if (!creator) return;
    let column = creator;
    while (column && column.parentElement && column.parentElement.tagName !== 'MAIN') {
      const parent = column.parentElement;
      if (getComputedStyle(parent).display === 'flex' && parent.children.length >= 2 && column.getBoundingClientRect().width >= 200) break;
      column = parent;
    }
    const row = column && column.parentElement;
    if (!row || row.tagName === 'MAIN' || row.children.length < 2) return;
    if (column.getAttribute('data-zc-sidebar') !== '1') column.setAttribute('data-zc-sidebar', '1');
    if (row.getAttribute('data-zc-center-row') !== '1') row.setAttribute('data-zc-center-row', '1');
  };

  const FOLD_MIN_HEIGHT = 520;
  const FOLD_ARROW_DOWN = 'M6 9l6 6 6-6';
  const FOLD_ARROW_UP = 'M6 15l6-6 6 6';

  let foldFab = null;
  let foldFabTarget = null;
  let foldFabFrame = 0;
  let foldPinned = null;

  const restoreFoldedAnswers = () => {
    document.querySelectorAll('.zc-fold-collapsed, .zc-fold-expanded').forEach((root) => {
      root.classList.remove('zc-fold-collapsed', 'zc-fold-expanded');
      root.removeAttribute('data-zc-fold');
      root.querySelectorAll('.zc-fold-bar, .zc-fold-floating, .zc-fold-toggle').forEach((node) => node.remove());
    });
    if (foldFab) foldFab.remove();
    foldFab = null;
    foldFabTarget = null;
    foldPinned = null;
  };

  const syncFoldButtons = (root) => {
    const expanded = root.getAttribute('data-zc-fold') === 'expanded';
    const label = expanded ? '收起全文' : '展开全文';
    root.querySelectorAll('.zc-fold-toggle').forEach((button) => {
      const textNode = button.querySelector('.zc-fold-label');
      if (textNode && textNode.textContent !== label) textNode.textContent = label;
      const arrow = button.querySelector('.zc-fold-icon path');
      if (arrow) arrow.setAttribute('d', expanded ? FOLD_ARROW_UP : FOLD_ARROW_DOWN);
      button.setAttribute('aria-label', label);
      button.setAttribute('title', label);
      button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    });
  };

  const applyFoldState = (root, expanded) => {
    root.classList.toggle('zc-fold-collapsed', !expanded);
    root.classList.toggle('zc-fold-expanded', expanded);
    root.setAttribute('data-zc-fold', expanded ? 'expanded' : 'collapsed');
    syncFoldButtons(root);
  };

  const collectFoldTargets = () => {
    const targets = [];
    for (const root of document.querySelectorAll('.Question-mainColumn .List-item')) {
      if (root.closest(`#${ROOT_ID}`)) continue;
      const inner = root.querySelector('.RichContent-inner');
      if (!inner) continue;
      targets.push({ kind: 'answer', root, inner });
    }
    // 专栏文章详情页（zhuanlan.zhihu.com/p/…）：长文默认折叠，右侧圆形按钮随时展开/收起。
    for (const root of document.querySelectorAll('#root .Post-Main')) {
      if (root.closest(`#${ROOT_ID}`)) continue;
      const inner = root.querySelector('.Post-RichText');
      if (!inner) continue;
      targets.push({ kind: 'article', root, inner });
    }
    return targets;
  };

  const isFoldable = (target) => {
    const state = target.root.getAttribute('data-zc-fold');
    if (state === 'expanded' || state === 'collapsed') return true;
    return target.inner.scrollHeight > FOLD_MIN_HEIGHT && !!target.inner.getBoundingClientRect().width;
  };

  // 取「当前正在读的」那篇：优先视口中心所在的目标，否则取离中心最近的可见目标。
  const pickFoldTarget = () => {
    const targets = collectFoldTargets();
    if (!targets.length) return null;
    const viewport = window.innerHeight || document.documentElement.clientHeight || 0;
    if (!viewport) return null;
    const center = viewport / 2;
    if (foldPinned) {
      // 点按钮收起后会平滑滚到折叠底部；滚动到位前保持钉住刚操作的目标，避免按钮中途丢失。
      // 到位后（或超时后）用户自己滚走就立刻放弃钉住。
      const pinned = Date.now() < foldPinned.until
        ? targets.find((target) => target.root === foldPinned.root)
        : null;
      if (pinned) {
        const rect = pinned.inner.getBoundingClientRect();
        if (rect.top <= center && rect.bottom >= center) {
          foldPinned.landed = true;
          return pinned;
        }
        if (!foldPinned.landed) return pinned;
      }
      foldPinned = null;
    }
    let best = null;
    let bestScore = Infinity;
    for (const target of targets) {
      const rect = target.inner.getBoundingClientRect();
      if (rect.height < 1) continue;
      let score;
      if (rect.top <= center && rect.bottom >= center) score = 0;
      else if (rect.bottom < 0 || rect.top > viewport) continue;
      else score = Math.min(Math.abs(rect.top - center), Math.abs(rect.bottom - center));
      if (score >= bestScore) continue;
      if (!isFoldable(target)) continue;
      bestScore = score;
      best = target;
    }
    return best;
  };

  // 圆形按钮贴在正文右侧的空白区；窗口太窄时退到右侧边缘，避免压住正文。
  const positionFoldFab = (target) => {
    if (!foldFab) return;
    const rect = target.inner.getBoundingClientRect();
    const size = 42;
    const gap = 16;
    const edge = 10;
    let left = rect.right + gap;
    if (left + size > window.innerWidth - edge) left = window.innerWidth - size - edge;
    if (left < edge) left = edge;
    foldFab.style.left = `${Math.round(left)}px`;
    foldFab.style.top = '50%';
  };

  // 收起后瞬移到「原来折叠的底部」：让 520px 折叠边界与下方展开按钮直接出现在视口内，不做平滑滚动。
  const scrollToFoldBottom = (target) => {
    const rootTop = target.root.getBoundingClientRect().top + window.scrollY;
    const innerTop = target.inner.getBoundingClientRect().top + window.scrollY;
    const foldBottom = innerTop + FOLD_MIN_HEIGHT;
    const viewport = window.innerHeight || document.documentElement.clientHeight || 0;
    const top = Math.max(rootTop - 76, foldBottom - viewport + 140);
    window.scrollTo({ top: Math.max(0, Math.round(top)), behavior: 'instant' });
  };

  const restoreViewportAnchor = (el, beforeTop) => {
    const delta = el.getBoundingClientRect().top - beforeTop;
    if (Math.abs(delta) <= 1) return;
    window.scrollTo({ top: Math.max(0, Math.round(window.scrollY + delta)), behavior: 'instant' });
  };

  const isElementInViewport = (el) => {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    const viewport = window.innerHeight || document.documentElement.clientHeight || 0;
    return rect.height > 0 && rect.bottom > 0 && rect.top < viewport;
  };

  const toggleFoldTarget = (target, anchorButton = null) => {
    const expanded = target.root.getAttribute('data-zc-fold') === 'expanded';
    foldPinned = null;
    if (expanded) {
      // 优先锚定可见的底部展开/收起按钮，瞬移补偿高度变化，让按钮与下方内容停在原屏幕位置。
      const inlineBtn = anchorButton && anchorButton.isConnected
        ? anchorButton
        : target.root.querySelector('.zc-fold-toggle');
      if (inlineBtn && isElementInViewport(inlineBtn)) {
        const beforeTop = inlineBtn.getBoundingClientRect().top;
        applyFoldState(target.root, false);
        restoreViewportAnchor(inlineBtn, beforeTop);
      } else {
        // 从长文中段点右侧悬浮按钮收起时，直接瞬移到折叠底部，避免滚动动画。
        applyFoldState(target.root, false);
        scrollToFoldBottom(target);
      }
    } else {
      // 展开时锚定正文顶部，防止浏览器 scroll anchoring 把页面拉到文末。
      const beforeInnerTop = target.inner.getBoundingClientRect().top;
      applyFoldState(target.root, true);
      restoreViewportAnchor(target.inner, beforeInnerTop);
    }
    updateFoldFab();
  };

  const ensureFoldFab = () => {
    if (foldFab && foldFab.isConnected) return foldFab;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'zc-fold-fab';
    button.hidden = true;
    button.innerHTML = '<svg class="zc-fold-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg>';
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const target = foldFabTarget || pickFoldTarget();
      if (!target) return;
      toggleFoldTarget(target);
    });
    document.body.appendChild(button);
    foldFab = button;
    return button;
  };

  const resolveFoldTarget = (target) => {
    if (!target || !target.root) return null;
    if (target.inner && target.inner.isConnected) return target;
    const inner = target.kind === 'article'
      ? target.root.querySelector('.Post-RichText')
      : target.root.querySelector('.RichContent-inner');
    return inner ? { kind: target.kind, root: target.root, inner } : null;
  };

  const ensureInlineFoldBar = (target) => {
    const { root, inner } = target;
    const host = target.kind === 'article'
      ? root.querySelector('.Post-RichTextContainer') || inner
      : inner.closest('.RichContent > span') || inner;
    if (!host || !host.parentElement) return null;
    let bar = host.parentElement.querySelector(':scope > .zc-fold-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'zc-fold-bar';
      host.insertAdjacentElement('afterend', bar);
    }
    let button = bar.querySelector('.zc-fold-toggle');
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'zc-fold-toggle';
      button.innerHTML = '<span class="zc-fold-label">展开全文</span><svg class="zc-fold-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg>';
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const current = resolveFoldTarget(target);
        if (current) toggleFoldTarget(current, button);
      });
      bar.appendChild(button);
    }
    return button;
  };

  const updateFoldFab = () => {
    if (state.settings.foldLongAnswers === false) {
      restoreFoldedAnswers();
      return;
    }
    const target = pickFoldTarget();
    if (!target) {
      foldFabTarget = null;
      if (foldFab) foldFab.hidden = true;
      return;
    }
    const button = ensureFoldFab();
    foldFabTarget = target;
    const expanded = target.root.getAttribute('data-zc-fold') === 'expanded';
    const label = expanded ? '收起全文' : '展开全文';
    const arrow = button.querySelector('.zc-fold-icon path');
    if (arrow) arrow.setAttribute('d', expanded ? FOLD_ARROW_UP : FOLD_ARROW_DOWN);
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
    button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    button.hidden = false;
    positionFoldFab(target);
  };

  const scheduleFoldFabUpdate = () => {
    if (foldFabFrame) return;
    foldFabFrame = window.requestAnimationFrame(() => {
      foldFabFrame = 0;
      try {
        updateFoldFab();
      } catch (error) {
        console.error('[zhihu-clean] fold fab update failed', error);
      }
    });
  };

  const foldLongAnswers = () => {
    if (state.settings.foldLongAnswers === false) {
      restoreFoldedAnswers();
      return;
    }
    for (const target of collectFoldTargets()) {
      const { root, inner } = target;
      if (!root.getAttribute('data-zc-fold')) {
        if (!inner.getBoundingClientRect().width) continue;
        if (inner.scrollHeight <= FOLD_MIN_HEIGHT) continue;
        applyFoldState(root, false);
      }
      ensureInlineFoldBar(target);
      syncFoldButtons(root);
    }
    updateFoldFab();
  };

  // 知乎问题页回答自带一套「收起 / 阅读全文」折叠：移除它的 is-collapsed 与
  // RichContent-inner--collapsed 状态，配合 CSS 中和内联 max-height 与负边距占位，只保留脚本自己的折叠控件。
  const stripNativeAnswerFold = () => {
    document.querySelectorAll('.Question-mainColumn .RichContent.is-collapsed').forEach((rich) => {
      rich.classList.remove('is-collapsed');
    });
    document.querySelectorAll('.Question-mainColumn .RichContent-inner--collapsed').forEach((inner) => {
      inner.classList.remove('RichContent-inner--collapsed');
    });
  };

  const scanPage = () => {
    if (!booted || !document.body) return;
    markRecentViewedLayout();
    stripNativeAnswerFold();
    foldLongAnswers();
    decorateContentRoots();
    decorateComments();
    decorateProfile();
    syncAllButtons();
    cleanHeaderBadges();
    alignSearchTabs();
    cleanTitle();
  };

  const scheduleScan = () => {
    if (scanTimer) return;
    scanTimer = window.setTimeout(() => {
      scanTimer = 0;
      try {
        scanPage();
      } catch (error) {
        console.error('[zhihu-clean] scan failed', error);
      }
    }, 180);
  };

  /* ------------------------------------------------------------------ *
   * 面板 UI
   * ------------------------------------------------------------------ */
  const updateFab = () => {
    if (!ui.count) return;
    const count = state.blockedUsers.length;
    ui.count.textContent = String(count);
    ui.count.hidden = count === 0;
  };

  const setPanelOpen = (open) => {
    if (!ui.overlay) return;
    ui.overlay.classList.toggle('is-open', !!open);
    document.documentElement.classList.toggle('zc-panel-open', !!open);
    if (open) {
      renderPanel();
      window.setTimeout(() => {
        if (ui.search) ui.search.focus();
      }, 30);
    }
  };

  const buildUserRow = (user) => {
    const row = document.createElement('div');
    row.className = 'zc-user';

    const link = document.createElement('a');
    link.className = 'zc-user-name';
    const slug = user.urlToken || user.id || '';
    link.href = slug ? `https://www.zhihu.com/people/${encodeURIComponent(slug)}` : 'https://www.zhihu.com/people/';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = user.name || slug;
    link.title = user.name || slug;

    const source = document.createElement('span');
    source.className = `zc-src ${user.source === 'zhihu' ? 'zc-src--zhihu' : 'zc-src--local'}`;
    source.textContent = user.source === 'zhihu' ? '知乎' : '本地';

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'zc-user-remove';
    remove.dataset.zcRemove = keyOf(user);
    remove.setAttribute('aria-label', `解除屏蔽 ${user.name || slug}`);
    remove.title = '解除屏蔽';
    remove.textContent = '×';

    row.append(link, source, remove);
    return row;
  };

  const renderUserList = () => {
    if (!ui.list) return;
    const query = ui.query;
    const all = state.blockedUsers;
    const matched = query
      ? all.filter((user) => {
          const name = String(user.name || '').toLowerCase();
          const token = String(user.urlToken || '').toLowerCase();
          const id = String(user.id || '').toLowerCase();
          return name.includes(query) || token.includes(query) || id.includes(query);
        })
      : all;

    ui.list.textContent = '';
    if (!matched.length) {
      const empty = document.createElement('div');
      empty.className = 'zc-empty';
      empty.textContent = all.length
        ? '没有匹配的用户'
        : '黑名单还是空的。点作者旁的「屏蔽」，或点上方「导入」载入旧脚本的备份。';
      ui.list.appendChild(empty);
    } else {
      const limit = 300;
      const fragment = document.createDocumentFragment();
      matched.slice(0, limit).forEach((user) => fragment.appendChild(buildUserRow(user)));
      ui.list.appendChild(fragment);
      if (ui.note) {
        if (matched.length > limit) {
          ui.note.textContent = `共 ${all.length} 人，匹配 ${matched.length} 人，仅显示前 ${limit} 条，请用搜索缩小范围`;
        } else if (query) {
          ui.note.textContent = `匹配 ${matched.length} / ${all.length} 人`;
        } else {
          ui.note.textContent = '';
        }
      }
    }
    if (!matched.length && ui.note) ui.note.textContent = '';
    if (ui.total) ui.total.textContent = `${all.length} 人`;
  };

  const syncButton = () => {
    if (!ui.syncButton) return;
    ui.syncButton.disabled = ui.syncing;
    ui.syncButton.textContent = ui.syncing ? '同步中…' : '同步知乎黑名单';
  };

  const renderPanel = () => {
    if (!ui.root) return;
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      const input = ui.root.querySelector(`[data-zc-setting="${key}"]`);
      if (input) input.checked = !!state.settings[key];
    }
    if (ui.search && ui.search.value !== ui.query) ui.search.value = ui.query;
    if (ui.theme) ui.theme.value = normalizeThemeMode(state.settings.themeMode);
    syncButton();
    renderUserList();
  };

  const openPanel = () => {
    if (ui.overlay) ui.overlay.classList.add('is-open');
    renderPanel();
    window.setTimeout(() => {
      if (ui.search && ui.overlay && ui.overlay.classList.contains('is-open')) ui.search.focus();
    }, 30);
  };

  const closePanel = () => {
    if (ui.overlay) ui.overlay.classList.remove('is-open');
  };

  const clearList = async () => {
    if (!state.blockedUsers.length) return;
    const ok = confirm(`清空脚本里的黑名单列表（${state.blockedUsers.length} 人）？\n\n只会清空本地记录，不会自动解除知乎官方黑名单。`);
    if (!ok) return;
    state.blockedUsers = [];
    await afterUsersChanged();
    toast('已清空本地黑名单列表');
  };

  const handleRemoveClick = async (key) => {
    const user = state.blockedUsers.find((item) => keyOf(item) === key);
    if (user) await unblockUser(user);
  };

  const ensureUi = () => {
    if (document.getElementById(ROOT_ID)) {
      ui.root = document.getElementById(ROOT_ID);
      return;
    }
    const root = document.createElement('div');
    root.id = ROOT_ID;
    root.innerHTML = `
      <button type="button" class="zc-fab" data-zc-open aria-label="打开清净模式设置" title="黑名单与设置">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"></path></svg>
        <span>清净</span>
        <span class="zc-fab-count" data-zc-count hidden>0</span>
      </button>
      <div class="zc-overlay" data-zc-overlay>
        <div class="zc-panel" role="dialog" aria-modal="true" aria-labelledby="zc-title">
          <div class="zc-head">
            <div>
              <div class="zc-title" id="zc-title">知乎清净模式</div>
              <div class="zc-sub">去侧栏 · 去推广 · 黑名单</div>
            </div>
            <button type="button" class="zc-icon-btn" data-zc-close aria-label="关闭">×</button>
          </div>
          <div class="zc-body">
            <div class="zc-toolbar">
              <button type="button" class="zc-btn zc-btn--primary" data-zc-sync>同步知乎黑名单</button>
              <button type="button" class="zc-btn" data-zc-export>导出</button>
              <button type="button" class="zc-btn" data-zc-import>导入</button>
              <button type="button" class="zc-btn zc-btn--danger" data-zc-clear>清空列表</button>
              <input type="file" data-zc-file accept=".json,.txt,application/json,text/plain" hidden>
            </div>
            <div class="zc-progress" data-zc-progress></div>
            <label class="zc-theme-row">
              <span class="zc-theme-label">主题</span>
              <select class="zc-select" data-zc-theme aria-label="主题">
                <option value="auto">自动（跟随系统）</option>
                <option value="light">浅色</option>
                <option value="dark">深色</option>
              </select>
            </label>
            <div class="zc-settings">
              <label class="zc-switch"><input type="checkbox" data-zc-setting="unlockCopy"><span>解除知乎复制限制</span></label>
              <label class="zc-switch"><input type="checkbox" data-zc-setting="foldLongAnswers"><span>折叠过长的回答与文章</span></label>
              <label class="zc-switch"><input type="checkbox" data-zc-setting="showBlockButton"><span>显示“屏蔽”按钮</span></label>
              <label class="zc-switch"><input type="checkbox" data-zc-setting="hideBlockedContent"><span>隐藏黑名单用户的内容</span></label>
              <label class="zc-switch"><input type="checkbox" data-zc-setting="hideBlockedComments"><span>隐藏黑名单用户的评论</span></label>
            </div>
            <div class="zc-search-wrap">
              <input type="search" class="zc-search" data-zc-search placeholder="搜索黑名单用户名…" autocomplete="off">
              <span class="zc-total" data-zc-total>0 人</span>
            </div>
            <div class="zc-list" data-zc-list></div>
            <div class="zc-note" data-zc-note></div>
            <div class="zc-hint">导入兼容本脚本的备份文件，也兼容「知乎修改器」的「黑名单 - 配置导出」文件。清空列表只清理本地记录，不会自动解除知乎官方黑名单。</div>
          </div>
        </div>
      </div>
      <div class="zc-toast" data-zc-toast role="status" aria-live="polite"></div>
    `;
    document.body.appendChild(root);

    ui.root = root;
    ui.overlay = root.querySelector('[data-zc-overlay]');
    ui.fab = root.querySelector('[data-zc-open]');
    ui.count = root.querySelector('[data-zc-count]');
    ui.list = root.querySelector('[data-zc-list]');
    ui.search = root.querySelector('[data-zc-search]');
    ui.progress = root.querySelector('[data-zc-progress]');
    ui.total = root.querySelector('[data-zc-total]');
    ui.note = root.querySelector('[data-zc-note]');
    ui.toast = root.querySelector('[data-zc-toast]');
    ui.file = root.querySelector('[data-zc-file]');
    ui.theme = root.querySelector('[data-zc-theme]');
    ui.syncButton = root.querySelector('[data-zc-sync]');

    root.addEventListener('click', (event) => {
      const target = event.target && event.target.closest ? event.target.closest('[data-zc-open], [data-zc-close], [data-zc-sync], [data-zc-export], [data-zc-import], [data-zc-clear], [data-zc-remove]') : null;
      if (!target || !root.contains(target)) return;
      if (target.hasAttribute('data-zc-open')) {
        openPanel();
      } else if (target.hasAttribute('data-zc-close')) {
        closePanel();
      } else if (target.hasAttribute('data-zc-remove')) {
        handleRemoveClick(target.dataset.zcRemove || '');
      } else if (target.hasAttribute('data-zc-export')) {
        exportState();
      } else if (target.hasAttribute('data-zc-import')) {
        if (ui.file) {
          ui.file.value = '';
          ui.file.click();
        }
      } else if (target.hasAttribute('data-zc-sync')) {
        syncZhihuBlacklist();
      } else if (target.hasAttribute('data-zc-clear')) {
        clearList();
      }
    });

    ui.overlay.addEventListener('click', (event) => {
      if (event.target === ui.overlay) closePanel();
    });

    root.addEventListener('input', (event) => {
      const target = event.target;
      if (target && target.matches && target.matches('[data-zc-search]')) {
        ui.query = String(target.value || '').trim().toLowerCase();
        renderUserList();
      }
    });

    root.addEventListener('change', async (event) => {
      const target = event.target;
      if (!target || !target.matches) return;
      if (target.matches('[data-zc-setting]')) {
        const key = target.dataset.zcSetting;
        if (!(key in DEFAULT_SETTINGS) || key === 'themeMode') return;
        state.settings[key] = !!target.checked;
        if (key === 'unlockCopy') applyCopyUnlock();
        if (key === 'showBlockButton' && !target.checked) removeAllBlockButtons();
        await saveState();
        scanPage();
        return;
      }
      if (target.matches('[data-zc-theme]')) {
        state.settings.themeMode = normalizeThemeMode(target.value);
        applyTheme();
        await saveState();
        const labels = { auto: '自动', light: '浅色', dark: '深色' };
        const modeLabel = `${labels[state.settings.themeMode]}${state.settings.themeMode === 'auto' ? `（跟随系统，当前${resolveTheme() === 'dark' ? '深色' : '浅色'}）` : ''}`;
        if (syncNativeThemeCookie()) {
          toast(`正在切换到${modeLabel}主题，刷新页面…`, 5000);
          reloadForNativeTheme(150);
          return;
        }
        renderPanel();
        toast(`主题：${modeLabel}`);
        return;
      }
      if (target.matches('[data-zc-file]')) {
        const file = target.files && target.files[0];
        if (file) await importFromFile(file);
      }
    });

    updateFab();
    renderPanel();
  };

  /* ------------------------------------------------------------------ *
   * 事件与启动
   * ------------------------------------------------------------------ */
  const onDocumentClick = async (event) => {
    const target = event.target;
    if (!target || !target.closest) return;
    const button = target.closest('.zc-block-btn[data-zc-block]');
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    if (button.disabled) return;
    const token = button.dataset.zcToken || '';
    const id = button.dataset.zcId || '';
    const name = button.dataset.zcName || '';
    const existing = findBlocked(token, id);
    if (existing) {
      await unblockUser(existing);
      return;
    }
    button.disabled = true;
    try {
      await addBlockFlow({ urlToken: token, id, name });
    } finally {
      button.disabled = false;
      syncAllButtons();
    }
  };

  const injectStyle = () => {
    const existing = document.getElementById(STYLE_ID);
    if (existing) {
      if (existing.textContent !== CSS) existing.textContent = CSS;
      return;
    }
    const parent = document.head || document.documentElement;
    if (!parent) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    parent.appendChild(style);
  };

  /* ------------------------------------------------------------------ *
   * 解除知乎复制限制
   * ------------------------------------------------------------------ */
  const applyCopyUnlock = () => {
    const root = document.documentElement;
    if (!root) return;
    root.classList.toggle('zc-unlock-copy', state.settings.unlockCopy !== false);
  };

  const writeSelectionToClipboard = (clipboardData, selection) => {
    const text = selection.toString();
    let html = '';
    try {
      const range = selection.getRangeAt(0);
      const box = document.createElement('div');
      box.appendChild(range.cloneContents());
      box.querySelectorAll(`#${ROOT_ID}, .zc-block-btn, .zc-toast`).forEach((node) => node.remove());
      html = box.innerHTML;
    } catch {
      html = '';
    }
    clipboardData.setData('text/plain', text);
    if (html) clipboardData.setData('text/html', html);
  };

  const onCopyCapture = (event) => {
    if (state.settings.unlockCopy === false) return;
    if (!event.clipboardData) return;
    const selection = window.getSelection ? window.getSelection() : null;
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return;
    const text = selection.toString();
    if (!text) return;
    try {
      // 先写入纯净的选中文本，再阻止知乎的 copy 监听器追加版权尾巴或弹出登录提示。
      writeSelectionToClipboard(event.clipboardData, selection);
      event.preventDefault();
      event.stopImmediatePropagation();
    } catch {
      // 不支持 clipboardData 的环境交回浏览器默认复制
    }
  };

  let nativeFoldGuardInstalled = false;
  const installNativeFoldGuard = () => {
    if (nativeFoldGuardInstalled) return;
    nativeFoldGuardInstalled = true;
    // window 捕获阶段先于知乎 React 根节点的点击处理，拦掉官方「收起 / 阅读全文」按钮的点击。
    window.addEventListener(
      'click',
      (event) => {
        const target = event.target;
        if (!target || !target.closest) return;
        const rich = target.closest('.Question-mainColumn .RichContent');
        if (!rich) return;
        if (rich.classList.contains('is-collapsed')) rich.classList.remove('is-collapsed');
        rich.querySelectorAll('.RichContent-inner--collapsed').forEach((inner) => {
          inner.classList.remove('RichContent-inner--collapsed');
        });
        const toggle = target.closest('.ContentItem-rightButton, .ContentItem-expandButton, [data-content-toggle-placement], .RichContent-collapsedText');
        if (!toggle || !rich.contains(toggle)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
      },
      true
    );
  };

  let copyGuardInstalled = false;
  const installCopyGuard = () => {
    if (copyGuardInstalled) return;
    copyGuardInstalled = true;
    window.addEventListener('copy', onCopyCapture, true);
    window.addEventListener(
      'selectstart',
      (event) => {
        if (state.settings.unlockCopy === false) return;
        // 页面通过 selectstart 阻止选中时，拦截它的监听器，但不取消浏览器默认的选中行为。
        event.stopImmediatePropagation();
      },
      true
    );
  };

  const publicApi = {
    version: VERSION,
    getState: () => JSON.parse(JSON.stringify(state)),
    exportData: exportObject,
    importData,
    scan: scanPage,
    applyTheme,
    openPanel,
    closePanel,
    syncZhihuBlacklist,
  };

  const boot = async () => {
    injectStyle();
    applyCopyUnlock();
    installCopyGuard();
    installNativeFoldGuard();
    applyTheme();
    await loadState();
    applyTheme();
    applyCopyUnlock();
    if (syncNativeThemeCookie()) {
      reloadForNativeTheme(30);
      return;
    }

    const pageWindow = typeof unsafeWindow !== 'undefined' && unsafeWindow ? unsafeWindow : window;
    try {
      pageWindow.__zhihuClean = publicApi;
    } catch {
      // 忽略只读 window
    }

    const start = () => {
      if (booted || !document.body) return;
      booted = true;
      // document-start 极早期 documentElement/head 可能还不存在，injectStyle 会提前返回；
      // DOM 就绪后再补一次，确保样式一定注入。
      injectStyle();
      applyCopyUnlock();
      ensureUi();
      document.addEventListener('click', onDocumentClick, true);
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && ui.overlay && ui.overlay.classList.contains('is-open')) closePanel();
      });
      const observer = new MutationObserver(scheduleScan);
      observer.observe(document.documentElement, { childList: true, subtree: true });
      if (document.head) {
        const titleObserver = new MutationObserver(cleanTitle);
        titleObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
      }
      window.addEventListener('popstate', scheduleScan);
      window.addEventListener('resize', scheduleScan, { passive: true });
      // 折叠按钮跟随「当前正在读的」回答/文章，滚动时只做一次 rAF 级的重定位。
      window.addEventListener('scroll', scheduleFoldFabUpdate, { passive: true });
      // 搜索页的标签栏在 fixed 页头里，位置只靠视口坐标容易在 SPA 导航、
      // 滚动条出现/消失或过渡动画后失配；定时轻量校准，值未变化时不写样式。
      window.setInterval(() => {
        if (!booted) return;
        try {
          alignSearchTabs();
        } catch {
          // 忽略
        }
      }, 250);
      const themeObserver = new MutationObserver(() => {
        const desired = resolveTheme();
        if (document.documentElement.getAttribute('data-theme') !== desired) {
          document.documentElement.setAttribute('data-theme', desired);
        }
      });
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      const themeMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
      if (themeMedia) {
        const onSchemeChange = () => {
          if (normalizeThemeMode(state.settings.themeMode) !== 'auto') return;
          applyTheme();
          if (syncNativeThemeCookie()) reloadForNativeTheme(60);
        };
        if (themeMedia.addEventListener) themeMedia.addEventListener('change', onSchemeChange);
        else if (themeMedia.addListener) themeMedia.addListener(onSchemeChange);
      }
      cleanTitle();
      scheduleScan();
    };

    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start, { once: true });
  };

  boot().catch((error) => console.error('[zhihu-clean] boot failed', error));
})();
