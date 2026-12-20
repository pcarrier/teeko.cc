const { defineConfig } = require("cypress");

module.exports = defineConfig({
  projectId: "v6nwmt",
  e2e: {
    baseUrl: "http://127.0.0.1:4173",
    supportFile: false,
  },
});
