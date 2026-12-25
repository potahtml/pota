import {
	location,
	requestAnimationFrame,
	window,
} from '../../lib/std.js'
import { documentElement } from '../../use/dom.js'

/**
 * How long a page returned to may keep growing before its position is
 * no longer held, in milliseconds.
 */
const SETTLE = 3000

/** Input that means the user is moving the page themselves. */
const userInput = ['wheel', 'touchstart', 'pointerdown', 'keydown']

/** @type {Map<string, number>} */
const positions = new Map()

/** Set while a position is being held. @type {AbortController} */
let holding

let restored = false

/** The history entry, so visiting a url twice keeps two positions. */
const entryKey = () =>
	window.navigation?.currentEntry?.key ?? location.href

/** Whether the current history entry was returned to its position. */
export const isRestored = () => restored

/** @returns {number | undefined} Position the entry was left at */
export const savedPosition = () => positions.get(entryKey())

/** Remembers the position of each history entry as it scrolls. */
export const trackPositions = () =>
	window.addEventListener(
		'scroll',
		() => {
			// while held, the page passes through positions nobody chose
			if (!holding) positions.set(entryKey(), window.scrollY)
		},
		{ passive: true },
	)

function release() {
	holding?.abort()
	holding = undefined
}

/** Forgets the restored position, so routes scroll as usual. */
export function resetPosition() {
	release()
	restored = false
}

/**
 * Returns to a position, and again whenever the page changes height,
 * as async content may still be missing.
 *
 * @param {number} top
 */
export function restorePosition(top) {
	resetPosition()
	restored = true

	const controller = (holding = new AbortController())
	const { signal } = controller
	for (const type of userInput) {
		window.addEventListener(type, release, {
			capture: true,
			passive: true,
			signal,
		})
	}

	const deadline = performance.now() + SETTLE
	let height = -1

	const hold = () => {
		if (signal.aborted) return
		if (height !== documentElement.scrollHeight) {
			height = documentElement.scrollHeight
			window.scrollTo({ top, behavior: 'instant' })
		}
		performance.now() < deadline
			? requestAnimationFrame(hold)
			: release()
	}
	hold()
}
