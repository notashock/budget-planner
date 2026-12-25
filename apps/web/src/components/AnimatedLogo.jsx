import React from 'react';

/**
 * Animated Brand Logo for Budget Planner.
 * Concept: Dynamic Balance Spline & Pulse Node.
 * Represents deterministic cash balance projection with an active pulse node
 * anchored against the safety floor axis.
 */
export function AnimatedLogo({ size = 24 }) {
  return (
    <div
      className="animated-app-logo"
      style={{
        width: size,
        height: size,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: '8px',
        flexShrink: 0
      }}
      title="Budget Planner"
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="logo-svg"
      >
        {/* Outer subtle shield/frame */}
        <rect
          x="2"
          y="2"
          width="28"
          height="28"
          rx="7"
          className="logo-frame"
        />

        {/* Safety Floor Axis Line (Dotted baseline) */}
        <line
          x1="10.25"
          y1="22.75"
          x2="21.75"
          y2="22.75"
          className="logo-floor-line"
        />

        {/* Dynamic Running Balance Spline Curve */}
        <path
          d="M8 18.25C12.25 18.25 12.5 11.9 16 12.5S20.5 13.4 23.5 9.75"
          className="logo-spline-curve"
        />

        {/* Outer Glow Halo Ring on Current Day Balance Node */}
        <circle
          cx="16"
          cy="12.5"
          r="4.5"
          className="logo-pulse-aura"
        />

        {/* Core Solid Balance Node */}
        <circle
          cx="16"
          cy="12.5"
          r="2.8"
          className="logo-pulse-core"
        />
      </svg>
    </div>
  );
}
