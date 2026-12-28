// Keep native keyboard and deep-link behaviour. Each open guide expands
// below the full row, leaving the other shortcuts in their original places.
(() => {
  const guide = document.querySelector(".guide-list");
  if (!guide) return;
  const items = Array.from(guide.querySelectorAll("details.guide-row"));
  const contents = items.map(item => item.querySelector(".guide-copy"));
  if (contents.some(content => !content)) return;

  function update(opened) {
    items.forEach((item, index) => {
      if (opened && item !== opened) item.open = false;
      contents[index].hidden = !item.open;
    });
  }

  guide.append(...contents);
  items.forEach(item => item.addEventListener("toggle", () => update(item.open ? item : null)));
  update();
  guide.classList.add("enhanced");
})();
