/*
 * CST3144 After School Classes - Vue.js front-end ("Afterbell")
 *
 * All data comes from the Express.js REST API (hosted on render.com) using
 * fetch() and promises. Only Vue.js features are used for the interactivity
 * (no other JavaScript libraries).
 */

// Where the back-end lives. When the page is opened from localhost we use
// a local server, otherwise the render.com deployment. ?api=<url> in the
// page address overrides both (handy for testing).
const API_BASE = (function () {
  const override = new URLSearchParams(window.location.search).get('api');
  if (override) return override.replace(/\/+$/, '');
  if (['localhost', '127.0.0.1'].includes(window.location.hostname)) {
    return 'http://localhost:3000';
  }
  return 'https://m01045573-after-school.onrender.com';
})();

// Checkout validation rules (regular expressions).
const NAME_PATTERN = /^[A-Za-z]+(?: [A-Za-z]+)*$/; // letters only (single spaces allowed between names)
const PHONE_PATTERN = /^[0-9]+$/;                  // numbers only

// Colours used for teacher avatars (picked by position in the list).
const AVATAR_COLOURS = ['#ff5a36', '#4d7cfe', '#14a89a', '#8f4fe0', '#e57c0b', '#e8489f'];

const { createApp, nextTick } = Vue;

const app = createApp({
  data() {
    return {
      siteName: 'Afterbell',
      lessons: [],       // lessons currently shown (from the API)
      allLessons: [],    // every lesson (used for the stats and teacher cards)
      loading: false,
      slowServer: false, // true when the free render.com server is waking up
      error: '',
      sortBy: 'topic',   // topic | location | price | spaces
      sortOrder: 'asc',  // asc | desc
      cart: [],          // [{ lesson, quantity }] - one entry per lesson
      showCart: false,   // false = lessons page, true = cart page
      name: '',          // checkout form
      phone: '',
      submitting: false,
      checkoutError: '',
      confirmation: null, // details of the last order, shown after checkout
      searchQuery: '',
      searchTimer: null,
      requestCounter: 0,  // used to ignore out-of-date responses
      teachers: [],          // from GET /teachers
      selectedTeacherId: '', // '' = all teachers
      brokenImages: {},      // lesson ids whose image could not be loaded
      toasts: [],            // small pop-up notifications
      toastCounter: 0,
      bumpCart: false,       // makes the cart badge "bounce"
      poppedLessonId: null,  // makes a lesson card "bounce" when added
      scrolled: false,       // adds a shadow to the header after scrolling
      spotlightId: null,     // lesson card briefly highlighted after a hero card click
      heroIds: [],           // ids of the 3 random lessons shown in the hero
    };
  },

  watch: {
    // Search as the user types. Waits 300 ms after the last key press so
    // we do not send a request for every single letter.
    searchQuery() {
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => this.loadLessons(), 300);
    },
    // Choosing a teacher reloads the list with only their lessons.
    selectedTeacherId() {
      this.loadLessons();
    },
  },

  created() {
    this.loadTeachers();
    this.loadLessons();
  },

  mounted() {
    this.onScroll = () => { this.scrolled = window.scrollY > 10; };
    window.addEventListener('scroll', this.onScroll, { passive: true });
  },

  unmounted() {
    window.removeEventListener('scroll', this.onScroll);
  },

  computed: {
    // Total number of spaces in the cart.
    cartCount() {
      return this.cart.reduce((sum, item) => sum + item.quantity, 0);
    },

    cartTotal() {
      return this.cart.reduce((sum, item) => sum + item.lesson.price * item.quantity, 0);
    },

    selectedTeacher() {
      return this.teachers.find((t) => t._id === this.selectedTeacherId) || null;
    },

    // Checkout validation, done in JavaScript with regular expressions.
    nameValid() {
      return NAME_PATTERN.test(this.name.trim());
    },
    phoneValid() {
      return PHONE_PATTERN.test(this.phone.trim());
    },
    // The checkout button is only enabled when both fields are valid.
    canCheckout() {
      return this.nameValid && this.phoneValid && this.cart.length > 0 && !this.submitting;
    },

    // The lessons in the order chosen by the user. Works on a copy so the
    // original array from the API is left untouched.
    sortedLessons() {
      const direction = this.sortOrder === 'asc' ? 1 : -1;
      const valueOf = (lesson) => {
        if (this.sortBy === 'spaces') return this.spacesLeft(lesson);
        return lesson[this.sortBy];
      };

      return [...this.lessons].sort((a, b) => {
        const x = valueOf(a);
        const y = valueOf(b);
        let result = typeof x === 'string'
          ? x.localeCompare(y, undefined, { sensitivity: 'base' })
          : x - y;
        if (result === 0) {
          // Same value: keep a stable, predictable order by subject.
          result = a.topic.localeCompare(b.topic);
          return result;
        }
        return result * direction;
      });
    },

    // Numbers shown in the hero section, worked out from the real data.
    stats() {
      const locations = new Set(this.allLessons.map((l) => l.location));
      return {
        classes: this.allLessons.length,
        teachers: this.teachers.length,
        spaces: this.allLessons.reduce((sum, l) => sum + this.spacesLeft(l), 0),
        locations: locations.size,
      };
    },

    // Three lessons for the floating cards in the hero section. Which ones
    // is chosen at random once per page load (see pickHeroLessons), and the
    // latest data for them is read from allLessons.
    heroLessons() {
      return this.heroIds
        .map((id) => this.allLessons.find((l) => l._id === id))
        .filter(Boolean);
    },

    // Short description of what the list is showing.
    resultSummary() {
      const n = this.lessons.length;
      let text = `${n} ${n === 1 ? 'class' : 'classes'}`;
      if (this.searchQuery.trim()) text += ` matching “${this.searchQuery.trim()}”`;
      if (this.selectedTeacher) text += ` taught by ${this.selectedTeacher.firstName}`;
      return text;
    },
  },

  methods: {
    // Small wrapper around fetch(): returns a promise of the parsed JSON and
    // rejects with the server's error message when the status is not 2xx.
    apiFetch(path, options) {
      return fetch(API_BASE + path, options).then(function (response) {
        return response.json().then(function (data) {
          if (!response.ok) {
            throw new Error(data.error || `Request failed (${response.status})`);
          }
          return data;
        });
      });
    },

    // Loads the lessons to show from the back-end:
    //  - GET /lessons                when there is no search and no teacher
    //  - GET /teachers/:id/lessons   when a teacher is chosen
    //  - GET /search?q=<text>        when the user has typed something
    //    (the search itself happens on the server, in MongoDB), optionally
    //    limited to the chosen teacher with &teacherId=<id>
    loadLessons() {
      const query = this.searchQuery.trim();
      const teacherId = this.selectedTeacherId;
      let path = '/lessons';
      if (query) {
        path = `/search?q=${encodeURIComponent(query)}`;
        if (teacherId) path += `&teacherId=${encodeURIComponent(teacherId)}`;
      } else if (teacherId) {
        path = `/teachers/${encodeURIComponent(teacherId)}/lessons`;
      }

      const requestId = ++this.requestCounter;
      this.loading = true;
      this.error = '';

      // The free render.com server sleeps when idle; tell the user if the
      // first request is slow instead of showing an empty page.
      const slowTimer = setTimeout(() => {
        if (requestId === this.requestCounter && this.loading) this.slowServer = true;
      }, 3000);

      return this.apiFetch(path)
        .then((lessons) => {
          if (requestId !== this.requestCounter) return; // a newer request was sent
          this.lessons = lessons;
          if (path === '/lessons') {
            this.allLessons = lessons;
            if (this.heroIds.length === 0) this.pickHeroLessons();
          } else {
            // Filtered results: still update those lessons in the full list
            // so the stats (e.g. spaces left) stay correct.
            this.allLessons = this.allLessons.map((l) => lessons.find((x) => x._id === l._id) || l);
          }
          this.refreshCartLessons(lessons);
        })
        .catch((err) => {
          if (requestId !== this.requestCounter) return;
          this.error = `Could not load lessons: ${err.message}`;
        })
        .finally(() => {
          clearTimeout(slowTimer);
          if (requestId === this.requestCounter) {
            this.loading = false;
            this.slowServer = false;
          }
        });
    },

    // Chooses 3 different lessons at random for the hero cards
    // (Fisher-Yates shuffle, then take the first three).
    pickHeroLessons() {
      const ids = this.allLessons.map((l) => l._id);
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      this.heroIds = ids.slice(0, 3);
    },

    // Keeps the copies of lessons stored in the cart up to date with the
    // latest data from the server (e.g. spaces).
    refreshCartLessons(lessons) {
      for (const item of this.cart) {
        const fresh = lessons.find((l) => l._id === item.lesson._id);
        if (fresh) item.lesson = { ...fresh };
      }
    },

    // GET /teachers - used for the "Teacher" drop-down and teacher cards.
    loadTeachers() {
      return this.apiFetch('/teachers')
        .then((teachers) => {
          this.teachers = teachers;
        })
        .catch((err) => {
          console.error('Could not load teachers', err);
        });
    },

    teacherOf(lesson) {
      return this.teachers.find((t) => t._id === lesson.teacherId) || null;
    },

    teacherName(lesson) {
      const teacher = this.teacherOf(lesson);
      return teacher ? `${teacher.firstName} ${teacher.lastName}` : '';
    },

    initials(teacher) {
      return teacher ? teacher.firstName[0] + teacher.lastName[0] : '';
    },

    avatarColour(teacher) {
      const index = this.teachers.indexOf(teacher);
      return AVATAR_COLOURS[(index < 0 ? 0 : index) % AVATAR_COLOURS.length];
    },

    // Subjects a teacher teaches, e.g. "Math · Science".
    teacherSubjects(teacher) {
      return this.allLessons
        .filter((l) => teacher.lessonIds.includes(l._id))
        .map((l) => l.topic)
        .join(' · ');
    },

    // "See classes" on a teacher card: filter the list and jump to it.
    showTeacher(teacher) {
      this.selectedTeacherId = this.selectedTeacherId === teacher._id ? '' : teacher._id;
      this.scrollTo('classes');
    },

    // Floating cards in the hero: scroll down to "Browse classes" and
    // briefly highlight that lesson's card. If a search or teacher filter
    // is hiding the lesson, the filters are cleared first.
    goToLesson(lesson) {
      const visible = this.lessons.some((l) => l._id === lesson._id);
      const show = () => {
        this.scrollTo('classes');
        setTimeout(() => {
          const card = document.getElementById('lesson-' + lesson._id);
          if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
          this.spotlightId = lesson._id;
          setTimeout(() => { this.spotlightId = null; }, 1800);
        }, 450);
      };
      if (visible) {
        show();
      } else {
        this.clearFilters();
        // wait for the full list to load again before scrolling to the card
        this.loadLessons().then(() => nextTick(show));
      }
    },

    clearSearch() {
      this.searchQuery = '';
    },

    clearFilters() {
      this.searchQuery = '';
      this.selectedTeacherId = '';
    },

    // How many spaces of this lesson are already in the cart.
    cartQuantity(lessonId) {
      const item = this.cart.find((i) => i.lesson._id === lessonId);
      return item ? item.quantity : 0;
    },

    // Spaces still available for a lesson = spaces in the database minus
    // the spaces this user has already put in the cart.
    spacesLeft(lesson) {
      return lesson.space - this.cartQuantity(lesson._id);
    },

    // The little availability meter on each card (one pip per space).
    spacePips(lesson) {
      const total = Math.min(10, Math.max(5, lesson.space));
      return Array.from({ length: total }, (_, i) => i < this.spacesLeft(lesson));
    },

    // Called by the "Add to cart" button (v-on:click). Adds ONE space to the
    // cart, which reduces the spaces left by one. Does nothing at 0 spaces.
    addToCart(lesson) {
      if (this.spacesLeft(lesson) <= 0) return;

      const item = this.cart.find((i) => i.lesson._id === lesson._id);
      if (item) {
        item.quantity++;
      } else {
        this.cart.push({ lesson: { ...lesson }, quantity: 1 });
      }

      this.animateAdd(lesson);
      const left = this.spacesLeft(lesson);
      this.notify(`${lesson.topic} added to your cart`, 'fa-solid fa-cart-plus', {
        detail: left === 0 ? 'That was the last space!' : `${left} ${left === 1 ? 'space' : 'spaces'} left`,
        undo: () => this.removeOne(lesson._id),
      });
    },

    // Short "bounce" animations on the card and the cart badge.
    animateAdd(lesson) {
      this.poppedLessonId = null;
      this.bumpCart = false;
      nextTick(() => {
        this.poppedLessonId = lesson._id;
        this.bumpCart = true;
        setTimeout(() => { this.bumpCart = false; this.poppedLessonId = null; }, 450);
      });
    },

    // "+" on the cart page: one more space of a lesson already in the cart.
    increase(item) {
      if (this.spacesLeft(item.lesson) <= 0) return;
      item.quantity++;
    },

    // Removes ONE space of a lesson from the cart. The space goes back to the
    // lesson on the lessons page (spacesLeft is worked out from the cart).
    removeFromCart(item) {
      item.quantity--;
      if (item.quantity === 0) {
        this.cart = this.cart.filter((i) => i !== item);
      }
      // Nothing left to show: go back to the lessons page.
      if (this.cart.length === 0) {
        this.showCart = false;
      }
    },

    // Removes every space of one lesson from the cart.
    removeAll(item) {
      this.cart = this.cart.filter((i) => i !== item);
      this.notify(`${item.lesson.topic} removed from your cart`, 'fa-solid fa-trash-can', {
        undo: () => this.restore(item.lesson, item.quantity),
      });
      if (this.cart.length === 0) {
        this.showCart = false;
      }
    },

    // Used by "Undo" on the "removed" notification. Puts the spaces back, but
    // never more than are still available (the user may have added the same
    // lesson again in the meantime), and never as a second cart entry.
    restore(lesson, quantity) {
      const existing = this.cart.find((i) => i.lesson._id === lesson._id);
      const free = lesson.space - (existing ? existing.quantity : 0);
      const amount = Math.min(quantity, free);
      if (amount <= 0) return;
      if (existing) {
        existing.quantity += amount;
      } else {
        this.cart.push({ lesson: { ...lesson }, quantity: amount });
      }
    },

    // Used by "Undo" on the "added to cart" notification.
    removeOne(lessonId) {
      const item = this.cart.find((i) => i.lesson._id === lessonId);
      if (item) this.removeFromCart(item);
    },

    // The cart button switches between the lessons page and the cart page.
    toggleCart() {
      this.showCart = !this.showCart;
      this.confirmation = null;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },

    // Header links: go back to the lessons page (if needed) and scroll.
    scrollTo(id) {
      const go = () => {
        const el = document.getElementById(id);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
      if (this.showCart) {
        this.showCart = false;
        this.confirmation = null;
        nextTick(go);
      } else {
        go();
      }
    },

    // Pop-up notification in the corner of the screen. Disappears after a
    // few seconds; "Undo" runs the given function.
    notify(message, icon, options) {
      const toast = {
        id: ++this.toastCounter,
        message,
        icon,
        detail: options && options.detail,
        undo: options && options.undo,
      };
      this.toasts.push(toast);
      if (this.toasts.length > 3) this.toasts.shift();
      setTimeout(() => this.dismissToast(toast.id), 4000);
    },

    dismissToast(id) {
      this.toasts = this.toasts.filter((t) => t.id !== id);
    },

    undoToast(toast) {
      if (toast.undo) toast.undo();
      this.dismissToast(toast.id);
    },

    // Checkout:
    //  1. POST /orders          - save the order in the "order" collection
    //  2. PUT /lessons/:id      - for every lesson in the order, set its
    //                             available spaces to the new number
    //  3. show a confirmation message and empty the cart
    checkout() {
      if (!this.canCheckout) return;

      const items = this.cart.map((i) => ({ lesson: i.lesson, quantity: i.quantity }));
      const order = {
        name: this.name.trim(),
        phone: this.phone.trim(),
        lessons: items.map((i) => ({ lessonId: i.lesson._id, quantity: i.quantity })),
      };
      const jsonHeaders = { 'Content-Type': 'application/json' };

      this.submitting = true;
      this.checkoutError = '';

      this.apiFetch('/orders', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify(order),
      })
        .then((saved) => {
          // Update the spaces of every lesson that was ordered. We read the
          // latest value first so the new number is always correct, even if
          // the spaces were changed elsewhere (e.g. from Postman).
          const updates = items.map((i) =>
            this.apiFetch(`/lessons/${i.lesson._id}`).then((latest) =>
              this.apiFetch(`/lessons/${i.lesson._id}`, {
                method: 'PUT',
                headers: jsonHeaders,
                body: JSON.stringify({ space: Math.max(0, latest.space - i.quantity) }),
              })
            )
          );
          return Promise.all(updates).then(() => saved);
        })
        .then((saved) => {
          this.confirmation = {
            orderId: saved.orderId,
            name: order.name,
            spaces: items.reduce((sum, i) => sum + i.quantity, 0),
            total: items.reduce((sum, i) => sum + i.lesson.price * i.quantity, 0),
            lessons: items.map((i) => `${i.lesson.topic} × ${i.quantity}`),
          };
          this.cart = [];
          this.name = '';
          this.phone = '';
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return this.loadLessons(); // refresh the spaces shown on the lessons page
        })
        .catch((err) => {
          this.checkoutError = `Sorry, the order could not be submitted: ${err.message}`;
        })
        .finally(() => {
          this.submitting = false;
        });
    },

    // Leaves the confirmation screen and goes back to the lessons.
    continueShopping() {
      this.confirmation = null;
      this.showCart = false;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },

    // Lesson images come from the back-end's static file middleware.
    imageUrl(lesson) {
      return `${API_BASE}/images/${encodeURIComponent(lesson.image)}`;
    },

    // If the image does not exist (the server answers 404) we show the
    // lesson's Font Awesome icon instead.
    imageFailed(lesson) {
      this.brokenImages[lesson._id] = true;
    },

    formatPrice(price) {
      return '£' + Number(price).toFixed(2);
    },
  },
});

// v-reveal: fades a section in the first time it scrolls into view.
// Uses the browser's IntersectionObserver (no extra library).
app.directive('reveal', {
  mounted(el) {
    if (!('IntersectionObserver' in window)) return;
    el.classList.add('reveal');
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          el.classList.add('revealed');
          observer.disconnect();
        }
      });
    }, { threshold: 0.12 });
    observer.observe(el);
  },
});

// v-count-up: animates a number from 0 up to its value.
function countUp(el, value) {
  const target = Number(value) || 0;
  const start = performance.now();
  const duration = 900;
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = Math.round(target * eased);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
app.directive('count-up', {
  mounted(el, binding) { countUp(el, binding.value); },
  updated(el, binding) {
    if (binding.value !== binding.oldValue) countUp(el, binding.value);
  },
});

app.mount('#app');
