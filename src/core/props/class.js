// node class / classList

import {
	isArray,
	isFunction,
	isObject,
	isString,
} from '../../lib/std.js'
import {
	cleanup,
	withPrevValue,
	withValue,
} from '../../lib/reactive.js'

import { addClass, removeClass } from '../../use/dom.js'

/**
 * @param {Element} node
 * @param {object | string | ArrayLike<any>} value
 * @url https://pota.quack.uy/setClass
 */
export const setClass = (node, value) => {
	isString(value)
		? node.setAttribute('class', value)
		: setClassList(node, value)
}

/**
 * @param {Element} node
 * @param {object | string | ArrayLike<any>} value
 * @param {string} localName
 */
export const setClassNS = (node, localName, value) => {
	isFunction(value) || !isObject(value)
		? setElementClass(node, localName, value)
		: setClassList(node, value)
}

/**
 * @param {Element} node
 * @param {object | string | ArrayLike<any>} value
 * @param {object | string | ArrayLike<any>} [prev]
 * @url https://pota.quack.uy/setClassList
 */
export function setClassList(node, value, prev) {
	if (isString(value) || value == null) {
		// an array prev cleaned itself up (see the array branch) and
		// may hold raw functions that classList would reject
		prev &&
			!isArray(prev) &&
			_setClassListValue(node, /** @type {string} */ (prev), false)
		value &&
			_setClassListValue(node, /** @type {string} */ (value), true)
	} else if (isArray(value)) {
		prev &&
			!isArray(prev) &&
			_setClassListValue(node, /** @type {string} */ (prev), false)

		/**
		 * Resolve items (functions/promises) like attribute arrays do.
		 * Snapshot the applied names each run: `withValue` re-fires
		 * with the same mutated copy on reactive item change. The
		 * cleanup removes the last applied names when the owning scope
		 * re-runs (the whole value swapped shape) or disposes.
		 */
		let prevNames
		cleanup(
			() => prevNames && _setClassListValue(node, prevNames, false),
		)
		withValue(value, value => {
			const names = value.flat(Infinity).filter(Boolean)
			prevNames && _setClassListValue(node, prevNames, false)
			_setClassListValue(node, names, true)
			prevNames = names
		})
	} else if (isObject(value)) {
		for (let name in value) {
			setElementClass(node, name, value[name])
		}
	} else if (isFunction(value)) {
		withPrevValue(value, (value, prev) => {
			setClassList(
				node,
				/** @type {object | string} */ (value),
				/** @type {object | string} */ (prev),
			)
		})
	}
}
/**
 * @param {Element} node
 * @param {string} name
 * @param {unknown} value
 */
export const setElementClass = (node, name, value) => {
	isFunction(value)
		? withPrevValue(value, (value, prev) => {
				if (!value && !prev) {
					// on initialization do not remove whats not there
				} else {
					_setClassListValue(node, name, value)
				}
			})
		: _setClassListValue(node, name, value)
}

/**
 * @param {Element} node
 * @param {string | string[]} name
 * @param {unknown} value
 */
const _setClassListValue = (node, name, value) => {
	// null, undefined or false, the class is removed
	!value ? removeClass(node, name) : addClass(node, name)
}
