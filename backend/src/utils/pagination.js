/**
 * Pagination Utility for Ambulance Finder API
 * Safely parses, validates, and bounds pagination query parameters (page, limit, offset).
 */

/**
 * Parses and sanitizes pagination parameters from req.query.
 *
 * @param {Object} query - req.query object from express
 * @param {Object} [options] - Options for pagination defaults and caps
 * @param {number} [options.defaultPage=1] - Fallback page number
 * @param {number} [options.defaultLimit=20] - Fallback limit number
 * @param {number} [options.maxLimit=100] - Maximum allowable items per page (DoS prevention)
 * @returns {{ page: number, limit: number, offset: number, getPaginationMeta: (total: number) => Object }}
 */
const getPaginationParams = (query = {}, options = {}) => {
  const defaultPage = options.defaultPage || 1;
  const defaultLimit = options.defaultLimit || 20;
  const maxLimit = options.maxLimit || 100;

  let page = parseInt(query.page, 10);
  if (isNaN(page) || page < 1) {
    page = defaultPage;
  }

  let limit = parseInt(query.limit, 10);
  if (isNaN(limit) || limit < 1) {
    limit = defaultLimit;
  } else if (limit > maxLimit) {
    limit = maxLimit;
  }

  const offset = Math.max(0, (page - 1) * limit);

  /**
   * Generates clean, robust pagination metadata for API responses
   * @param {number} totalCount - Total matching records from database
   */
  const getPaginationMeta = (totalCount = 0) => {
    const total = Math.max(0, parseInt(totalCount, 10) || 0);
    const pages = total === 0 ? 1 : Math.ceil(total / limit);

    return {
      total,
      page,
      limit,
      pages,
      hasNextPage: page < pages,
      hasPrevPage: page > 1,
    };
  };

  return {
    page,
    limit,
    offset,
    getPaginationMeta,
  };
};

/**
 * Reusable express-validator rules and middleware for pagination query parameters
 */
const { query, validationResult } = require('express-validator');

const paginationValidation = [
  query('page')
    .optional()
    .isInt({ min: 1 })
    .withMessage('page must be an integer greater than or equal to 1'),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 100 })
    .withMessage('limit must be an integer between 1 and 100'),
];

const validatePagination = [
  ...paginationValidation,
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        data: { errors: errors.array() },
      });
    }
    next();
  },
];

module.exports = {
  getPaginationParams,
  paginationValidation,
  validatePagination,
};
