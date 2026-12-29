// BR-UNITS-1..3: days of work are the only stored unit; hours are a display convenience. `hoursPerDay` is `settings.hoursPerDay`.
import { frac, roundHalfUp } from './rounding.ts';

const EPSILON = 1e-9;
// BR-API-1 gives `(days, settings)`; P4b built `(days, hoursPerDay)`. Both are accepted (P5c, P5a-SI-5).
const perDay = (settings: number | { hoursPerDay: number }): number => (typeof settings === 'number' ? settings : settings.hoursPerDay);

/** Days to hours for display: `days x hoursPerDay`, one decimal (`5` days at 7.5 gives `37.5`). */
export const toDisplayHours = (days: number, settings: number | { hoursPerDay: number }): number => roundHalfUp(days * perDay(settings) * 10 + EPSILON) / 10;

/** Hours typed by a person to the days that are sent: `hours / hoursPerDay`, three decimals (`80` hours at 7.5 gives `10.667`). */
export const toDays = (hours: number, settings: number | { hoursPerDay: number }): number => frac(hours / perDay(settings));
