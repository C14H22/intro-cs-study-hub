(() => {
 const control=document.querySelector('[data-global-theme]');
 control?.addEventListener('click',()=>{const theme=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=theme;try{localStorage.setItem('cs-theme',theme)}catch{}});
})();
