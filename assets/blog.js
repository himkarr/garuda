/* ==========================================================================
   GARUDA LAB — Blog interactions
   Mobile menu, reading progress, code copy buttons, and TOC highlighting.
   ========================================================================== */

(function () {
  'use strict';

  const byId = (id) => document.getElementById(id);

  /* ---------------- Mobile drawer ---------------- */
  const mobileBtn = byId('mobileMenuBtn');
  const mobileDrawer = byId('mobileDrawer');

  if (mobileBtn && mobileDrawer) {
    const setDrawer = (open) => {
      if (open) mobileDrawer.removeAttribute('hidden');
      else mobileDrawer.setAttribute('hidden', '');
      mobileBtn.setAttribute('aria-expanded', String(open));
    };

    mobileBtn.addEventListener('click', () => {
      setDrawer(mobileDrawer.hasAttribute('hidden'));
    });

    mobileDrawer.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => setDrawer(false));
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !mobileDrawer.hasAttribute('hidden')) {
        setDrawer(false);
        mobileBtn.focus();
      }
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth > 860 && !mobileDrawer.hasAttribute('hidden')) {
        setDrawer(false);
      }
    });
  }

  /* ---------------- Reading progress ---------------- */
  const progress = byId('readingProgress');
  let progressTicking = false;
  let tocProgressBar = null;
  let tocProgressPct = null;

  function updateProgress() {
    progressTicking = false;
    const doc = document.documentElement;
    const max = Math.max(1, doc.scrollHeight - window.innerHeight);
    const pct = Math.min(100, Math.max(0, (window.scrollY / max) * 100));
    if (progress) progress.style.width = pct.toFixed(2) + '%';
    if (tocProgressBar) tocProgressBar.style.width = pct.toFixed(1) + '%';
    if (tocProgressPct) tocProgressPct.textContent = Math.round(pct) + '%';
  }

  function requestProgress() {
    if (progressTicking) return;
    progressTicking = true;
    window.requestAnimationFrame(updateProgress);
  }

  if (progress) {
    updateProgress();
    window.addEventListener('scroll', requestProgress, { passive: true });
    window.addEventListener('resize', requestProgress);
  }

  /* ---------------- Copy buttons for code blocks ---------------- */
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise((resolve, reject) => {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.setAttribute('readonly', '');
      helper.style.position = 'fixed';
      helper.style.top = '-9999px';
      document.body.appendChild(helper);
      helper.select();
      try {
        const ok = document.execCommand('copy');
        document.body.removeChild(helper);
        if (ok) resolve();
        else reject(new Error('copy failed'));
      } catch (error) {
        document.body.removeChild(helper);
        reject(error);
      }
    });
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-copy]');
    if (!button) return;

    const block = button.closest('.code-block');
    const code = block ? block.querySelector('pre code') : null;
    if (!code) return;

    const originalLabel = button.textContent;
    copyText(code.textContent || '').then(() => {
      button.textContent = 'Copied';
      button.classList.add('is-copied');
      window.setTimeout(() => {
        button.textContent = originalLabel;
        button.classList.remove('is-copied');
      }, 1600);
    }).catch(() => {
      button.textContent = 'Select and copy';
      window.setTimeout(() => {
        button.textContent = originalLabel;
      }, 1800);
    });
  });

  /* ---------------- Table of contents highlighting + sliding indicator ---------------- */
  const tocLinks = Array.from(document.querySelectorAll('.toc-link'));
  const tocDetails = document.querySelector('.toc-details');
  const tocNav = document.querySelector('.toc-nav');

  if (tocLinks.length && tocNav) {
    // Inject slim reading progress meter under summary
    const summaryEl = tocDetails ? tocDetails.querySelector('summary') : null;
    if (summaryEl && !tocDetails.querySelector('.toc-progress-row')) {
      const row = document.createElement('div');
      row.className = 'toc-progress-row';
      row.setAttribute('aria-hidden', 'true');
      const track = document.createElement('div');
      track.className = 'toc-progress-track';
      tocProgressBar = document.createElement('div');
      tocProgressBar.className = 'toc-progress-bar';
      track.appendChild(tocProgressBar);
      tocProgressPct = document.createElement('span');
      tocProgressPct.className = 'toc-progress-pct';
      tocProgressPct.textContent = '0%';
      row.appendChild(track);
      row.appendChild(tocProgressPct);
      summaryEl.insertAdjacentElement('afterend', row);
      updateProgress();
    }

    // Inject animated vertical orange sliding bar
    const indicator = document.createElement('span');
    indicator.className = 'toc-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    tocNav.prepend(indicator);

    let tocLockUntil = 0;

    function moveTocIndicator(linkEl) {
      if (!linkEl) return;
      indicator.style.transform = 'translate3d(0, ' + linkEl.offsetTop + 'px, 0)';
      indicator.style.height = linkEl.offsetHeight + 'px';
    }

    function applyActiveToc(activeLink) {
      tocLinks.forEach((link) => {
        const isActive = link === activeLink;
        link.classList.toggle('is-active', isActive);
        if (isActive) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      });
      moveTocIndicator(activeLink);
    }

    const headingPairs = tocLinks
      .map((link) => {
        const id = decodeURIComponent(link.getAttribute('href') || '').replace(/^#/, '');
        const heading = id ? document.getElementById(id) : null;
        return heading ? { link, heading } : null;
      })
      .filter(Boolean);

    let tocTicking = false;

    function updateToc() {
      tocTicking = false;
      if (!headingPairs.length || performance.now() < tocLockUntil) return;

      let active = headingPairs[0];
      const probe = window.scrollY + Math.min(180, window.innerHeight * 0.3);

      for (const pair of headingPairs) {
        const top = pair.heading.getBoundingClientRect().top + window.scrollY;
        if (top <= probe) active = pair;
      }

      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
        active = headingPairs[headingPairs.length - 1];
      }

      applyActiveToc(active.link);
    }

    function requestToc() {
      if (tocTicking) return;
      tocTicking = true;
      window.requestAnimationFrame(updateToc);
    }

    const releaseTocLock = () => { tocLockUntil = 0; };
    window.addEventListener('wheel', releaseTocLock, { passive: true });
    window.addEventListener('touchstart', releaseTocLock, { passive: true });

    requestAnimationFrame(() => updateToc());
    window.addEventListener('scroll', requestToc, { passive: true });
    window.addEventListener('resize', () => {
      const current = tocLinks.find((l) => l.classList.contains('is-active')) || tocLinks[0];
      moveTocIndicator(current);
      requestToc();
    });

    tocLinks.forEach((link) => {
      link.addEventListener('click', () => {
        tocLockUntil = performance.now() + 700;
        applyActiveToc(link);
        if (tocDetails && window.matchMedia('(max-width: 1060px)').matches) {
          tocDetails.removeAttribute('open');
        }
      });
    });
  }
})();
