import { addEvent } from '../lib/reactive.js'
import { document } from './dom.js'

/**
 * Returns a ref function that fires `handler` when a `pointerdown`
 * occurs outside the element.
 *
 * @param {(e: PointerEvent, node: Element) => void} handler
 * @param {{ once?: boolean }} [options]
 * @returns {(node: Element) => Function}
 * @url https://pota.quack.uy/use/clickoutside
 */
export const clickOutside = (handler, options) => node =>
	addEvent(document, 'pointerdown', {
		handleEvent(e) {
			if (!node.contains(/** @type {Element} */ (e.target))) {
				handler(e, node)
			}
		},
		once: options?.once,
	})

/**
 * Returns a ref function that fires `handler` when the `Escape` key
 * is pressed anywhere in the document. The element itself is passed
 * to the handler so a single closure can handle several elements.
 *
 * @param {(e: KeyboardEvent, node: Element) => void} handler
 * @returns {(node: Element) => Function}
 * @url https://pota.quack.uy/use/clickoutside/escape
 */
export const escape = handler => node =>
	addEvent(document, 'keydown', e => {
		if (e.key === 'Escape') handler(e, node)
	})
