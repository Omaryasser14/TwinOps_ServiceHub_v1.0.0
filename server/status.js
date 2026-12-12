'use strict';
const config = require('./config');

const STATUSES = ['normal', 'warning', 'out_of_range', 'no_data'];

/**
 * Computes a machine's condition from its latest temperature and safe band.
 *  - no reading               -> no_data
 *  - outside [min, max]       -> out_of_range
 *  - within margin of an edge -> warning   (margin = 10 % of the band width)
 *  - otherwise                -> normal
 */
function computeStatus(temperatureC, minC, maxC, marginFraction = config.warningMarginFraction) {
  if (temperatureC === null || temperatureC === undefined) return 'no_data';
  if (temperatureC < minC || temperatureC > maxC) return 'out_of_range';
  const margin = (maxC - minC) * marginFraction;
  if (temperatureC < minC + margin || temperatureC > maxC - margin) return 'warning';
  return 'normal';
}

module.exports = { computeStatus, STATUSES };
