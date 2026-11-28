/**
 * Multipurpose Listing Custom Element
 * Isolated per-instance slider controller with zero global selectors,
 * Theme Editor lifecycle safety, and keyboard/resize support.
 */
if (!customElements.get('multipurpose-listing')) {
  class MultipurposeListing extends HTMLElement {
    constructor() {
      super();
      this.abortController = null;
      this.resizeObserver = null;
      this.rafId = null;
    }

    connectedCallback() {
      this.sliderEnabled = this.dataset.sliderEnabled === 'true';
      this.track = this.querySelector('[data-mpl-track]');
      this.prevButton = this.querySelector('[data-mpl-prev]');
      this.nextButton = this.querySelector('[data-mpl-next]');
      this.controlsContainer = this.querySelector('.mpl-controls');
      this.statusRegion = this.querySelector('[data-mpl-status]');

      if (!this.sliderEnabled || !this.track) {
        if (this.controlsContainer) {
          this.controlsContainer.hidden = true;
        }
        return;
      }

      this.abortController = new AbortController();
      const { signal } = this.abortController;

      if (this.prevButton) {
        this.prevButton.addEventListener('click', () => this.scrollByStep(-1), { signal });
      }
      if (this.nextButton) {
        this.nextButton.addEventListener('click', () => this.scrollByStep(1), { signal });
      }

      this.track.addEventListener(
        'scroll',
        () => {
          if (this.rafId !== null) return;
          this.rafId = window.requestAnimationFrame(() => {
            this.rafId = null;
            this.updateControlsState();
          });
        },
        { passive: true, signal }
      );

      this.track.addEventListener('keydown', (event) => this.handleKeydown(event), { signal });

      if ('ResizeObserver' in window) {
        this.resizeObserver = new ResizeObserver(() => this.updateControlsState());
        this.resizeObserver.observe(this.track);
      } else {
        window.addEventListener('resize', () => this.updateControlsState(), { signal });
      }

      this.updateControlsState();
    }

    disconnectedCallback() {
      if (this.abortController) {
        this.abortController.abort();
        this.abortController = null;
      }
      if (this.resizeObserver) {
        this.resizeObserver.disconnect();
        this.resizeObserver = null;
      }
      if (this.rafId !== null) {
        window.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    getScrollStep() {
      const firstSlide = this.track.querySelector('.mpl-slide');
      if (!firstSlide) {
        return Math.max(240, this.track.clientWidth * 0.8);
      }

      const styles = window.getComputedStyle(this.track);
      const gap = parseFloat(styles.columnGap || styles.gap || '0') || 0;
      const slideWidth = firstSlide.getBoundingClientRect().width + gap;
      if (slideWidth <= 0) {
        return this.track.clientWidth * 0.8;
      }

      const visibleCount = Math.max(1, Math.floor((this.track.clientWidth + gap) / slideWidth));
      return visibleCount * slideWidth;
    }

    scrollByStep(direction) {
      const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const step = this.getScrollStep();
      this.track.scrollBy({
        left: direction * step,
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
      });
    }

    handleKeydown(event) {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        this.scrollByStep(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        this.scrollByStep(1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        this.track.scrollTo({ left: 0, behavior: 'smooth' });
      } else if (event.key === 'End') {
        event.preventDefault();
        this.track.scrollTo({ left: this.track.scrollWidth, behavior: 'smooth' });
      }
    }

    updateControlsState() {
      if (!this.track) return;

      const tolerance = 2;
      const maxScrollLeft = Math.max(0, this.track.scrollWidth - this.track.clientWidth);
      const hasOverflow = maxScrollLeft > tolerance;

      if (this.controlsContainer) {
        this.controlsContainer.hidden = !hasOverflow;
      }

      const atStart = this.track.scrollLeft <= tolerance;
      const atEnd = this.track.scrollLeft >= maxScrollLeft - tolerance;

      if (this.prevButton) {
        this.prevButton.disabled = atStart || !hasOverflow;
        this.prevButton.setAttribute('aria-disabled', String(this.prevButton.disabled));
      }

      if (this.nextButton) {
        this.nextButton.disabled = atEnd || !hasOverflow;
        this.nextButton.setAttribute('aria-disabled', String(this.nextButton.disabled));
      }
    }
  }

  customElements.define('multipurpose-listing', MultipurposeListing);
}
