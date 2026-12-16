const $ = (id) => document.getElementById(id);
const DEFAULTS = { rootFolder: 'WebPagePDFs', paper: 'A4', includeHeader: true };

chrome.storage.local.get(Object.keys(DEFAULTS)).then((s) => {
  const v = { ...DEFAULTS, ...s };
  $('root').value = v.rootFolder;
  $('paper').value = v.paper;
  $('hdr').checked = v.includeHeader;
});

function save() {
  chrome.storage.local.set({
    rootFolder: $('root').value.trim(),
    paper: $('paper').value,
    includeHeader: $('hdr').checked,
  }).then(() => {
    $('saved').textContent = 'Saved';
    setTimeout(() => ($('saved').textContent = ''), 1200);
  });
}
for (const id of ['root', 'paper', 'hdr']) $(id).addEventListener('input', save);
