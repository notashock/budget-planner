/**
 * Provider-agnostic AI Assistant Interface.
 */
export class AIAssistantProvider {
  /**
   * Parses natural text into a structured draft item.
   * @param {string} _text
   * @returns {Promise<object>}
   */
  async parseText(_text) {
    throw new Error('parseText not implemented');
  }

  /**
   * Explains deterministic simulation results and suggests breach fixes.
   * @param {object} _timelineSummary
   * @param {number} _safetyFloor
   * @returns {Promise<object>}
   */
  async explainTimeline(_timelineSummary, _safetyFloor) {
    throw new Error('explainTimeline not implemented');
  }
}
