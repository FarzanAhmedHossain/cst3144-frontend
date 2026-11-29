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
    };
  },

  computed: {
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

    // GET /lessons - retrieves all the lessons.
    loadLessons() {
      this.loading = true;
      this.error = '';
      return this.apiFetch('/lessons')
        .then((lessons) => {
          this.lessons = lessons;
        })
        .catch((err) => {
          this.error = `Could not load lessons: ${err.message}`;
        })
        .finally(() => {
          this.loading = false;
        });
    },

    // Spaces still available for a lesson.
    spacesLeft(lesson) {
      return lesson.space;
    },

    formatPrice(price) {
      return '£' + Number(price).toFixed(2);
    },
  },
}).mount('#app');
