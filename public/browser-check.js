/*
 * A clear notice for a browser that cannot run the game, instead of a start screen that never ends.
 * Kept as plain old JavaScript and outside the bundle: a browser that is too old cannot read the bundle at all.
 * The versions below are the first with all of the features tested here; docs/browser-support.md has the same list.
 */
(function () {
  var isShown = false;

  function supports(selector) {
    return !!(window.CSS && CSS.supports && CSS.supports('selector(' + selector + ')'));
  }

  function isTooOld() {
    return !(supports(':has(a)') && supports('&') && window.HTMLDialogElement && window.structuredClone && Array.prototype.toSorted);
  }

  function add(parent, tag, text) {
    var el = document.createElement(tag);
    el.appendChild(document.createTextNode(text));
    parent.appendChild(el);

    return el;
  }

  function show() {
    if (isShown) return;
    isShown = true;
    var box = document.createElement('div');
    box.id = 'browser-notice';
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-labelledby', 'browser-notice-title');
    var inner = document.createElement('div');
    box.appendChild(inner);
    add(inner, 'h1', 'This browser cannot run SignalRange').id = 'browser-notice-title';
    add(inner, 'p', 'It is missing features that the game needs. Update the browser, or open this page in one of these:');
    var list = document.createElement('ul');
    inner.appendChild(list);
    add(list, 'li', 'Chrome, Edge or Brave, version 120 or newer');
    add(list, 'li', 'Firefox, version 121 or newer');
    add(list, 'li', 'Safari, version 17.2 or newer');
    add(inner, 'p', 'Your saved progress is not changed.');
    var button = add(inner, 'button', 'Try anyway');
    button.setAttribute('type', 'button');
    button.onclick = function () {
      box.parentNode.removeChild(box);
    };
    document.body.appendChild(box);
    button.focus();
  }

  if (isTooOld()) show();

  // The game's own code cannot be read here, although the tests above passed
  window.addEventListener('error', function (event) {
    if (event.error && event.error.name === 'SyntaxError' && document.getElementById('startup-screen')) show();
  });
})();
