const { initSuite, teardownSuite } = require("./suiteContext");

exports.mochaHooks = {
  async beforeAll() {
    this.timeout(90000);
    await initSuite();
  },
  async afterAll() {
    this.timeout(30000);
    await teardownSuite();
  },
};
