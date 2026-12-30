/* 星港中枢 4.1 · 界面文字锁定
 * 目的：面板内任何位置都不允许选中/拖拽文字、图片、链接去触发浏览器搜索或拖放；
 * 输入框、文本域、下拉框、可编辑区域保持正常输入/选择/粘贴。
 */
(function () {
  'use strict';

  function isEditable(target) {
    var n = target;
    while (n && n !== document.body && n !== document.documentElement) {
      if (n.nodeType === 1) {
        if (n.getAttribute && n.getAttribute('data-allow-select') === '1') return true;
        var tag = (n.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION' || n.isContentEditable) return true;
      }
      n = n.parentNode;
    }
    return false;
  }

  // 不允许开始文字选择（输入框除外）
  document.addEventListener('selectstart', function (e) {
    if (!isEditable(e.target)) e.preventDefault();
  }, true);

  // 不允许把文字/图片/链接拖出去（输入框内文字拖拽除外）
  document.addEventListener('dragstart', function (e) {
    if (!isEditable(e.target)) e.preventDefault();
  }, true);

  // 快速双击/三击也不选中文字（输入框除外）
  document.addEventListener('mousedown', function (e) {
    if (e.detail > 1 && !isEditable(e.target)) e.preventDefault();
  }, true);

  // 禁止把选中内容拖进页面；输入框仍可正常拖入文字
  document.addEventListener('drop', function (e) {
    if (isEditable(e.target)) return;
    // 文件拖拽上传区域（如 Docker 镜像导入、文件上传）继续放行
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) return;
    e.preventDefault();
  }, true);

  // 图片、链接默认不可拖拽；后续动态渲染的元素也生效
  document.addEventListener('DOMContentLoaded', function () {
    document.documentElement.style.setProperty('-webkit-user-drag', 'none');
  });
})();