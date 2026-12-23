/** Retitles the page's loading card for this mode. */
export function titleLoadingCard(): void {
  const title = document.getElementById('loading-title')
  const sub = document.getElementById('loading-sub')
  if (title) title.textContent = 'Sunken Atlantis'
  if (sub) sub.textContent = 'A drowned city on a reef shelf'
}

/** Fades the card out and resolves once it is gone, so captures never include it. */
export function dismissLoadingCard(): Promise<void> {
  const loader = document.getElementById('loading-screen')
  if (!loader) return Promise.resolve()
  return new Promise((resolve) => {
    const remove = () => {
      loader.remove()
      resolve()
    }
    loader.addEventListener('transitionend', remove, { once: true })
    // Safety net in case the transition event never fires.
    setTimeout(remove, 2000)
    loader.classList.add('loaded')
  })
}
