/*
 * CST3144 After School Classes - Vue.js front-end
 *
 * All data comes from the Express.js REST API (hosted on render.com) using
 * fetch() and promises.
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

const { createApp } = Vue;

createApp({
  data() {
    return {
      siteName: 'After School Classes',
      lessons: [],      // lessons currently shown (from the API)
      loading: false,
      error: '',
      sortBy: 'topic',  // topic | location | price | spaces
      sortOrder: 'asc', // asc | desc
      cart: [],         // [{ lesson, quantity }] - one entry per lesson
      showCart: false,  // false = lessons page, true = cart page
      name: '',         // checkout form
      phone: '',
      submitting: false,
      checkoutError: '',
      confirmation: null, // details of the last order, shown after checkout
      searchQuery: '',
      searchTimer: null,
      teachers: [],          // from GET /teachers
      selectedTeacherId: '', // '' = all teachers
      brokenImages: {},      // lesson ids whose image could not be loaded
      requestCounter: 0,  // used to ignore out-of-date responses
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
  },

  created() {
    this.loadTeachers();
    this.loadLessons();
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

      return this.apiFetch(path)
        .then((lessons) => {
          if (requestId !== this.requestCounter) return; // a newer request was sent
          this.lessons = lessons;
          this.refreshCartLessons(lessons);
        })
        .catch((err) => {
          if (requestId !== this.requestCounter) return;
          this.error = `Could not load lessons: ${err.message}`;
        })
        .finally(() => {
          if (requestId === this.requestCounter) this.loading = false;
        });
    },

    // Keeps the copies of lessons stored in the cart up to date with the
    // latest data from the server (e.g. spaces).
    refreshCartLessons(lessons) {
      for (const item of this.cart) {
        const fresh = lessons.find((l) => l._id === item.lesson._id);
        if (fresh) item.lesson = { ...fresh };
      }
    },

    // GET /teachers - used for the "Teacher" drop-down.
    loadTeachers() {
      return this.apiFetch('/teachers')
        .then((teachers) => {
          this.teachers = teachers;
        })
        .catch((err) => {
          console.error('Could not load teachers', err);
        });
    },

    teacherName(lesson) {
      const teacher = this.teachers.find((t) => t._id === lesson.teacherId);
      return teacher ? `${teacher.firstName} ${teacher.lastName}` : '';
    },

    clearSearch() {
      this.searchQuery = '';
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

    // The cart button switches between the lessons page and the cart page.
    toggleCart() {
      this.showCart = !this.showCart;
      this.confirmation = null;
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
          };
          this.cart = [];
          this.name = '';
          this.phone = '';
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
}).mount('#app');
