import React from 'react';

/** The installed app's own icon, used wherever the app shows its logo (mobile: widgets/app_icon.dart). */
export function AppIcon({ size = 80, className = '' }) {
  return <img src="/icon.svg" alt="" width={size} height={size} className={className} draggable="false" />;
}
