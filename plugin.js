'use strict';

module.exports = function startPlugin(RED) {
  const runtime = require('./lib/runtime.js');
  return runtime.start(RED);
};
