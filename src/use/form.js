// WIP

import { setElementStyle } from '../core/props/style.js'
import { addEvent } from '../lib/reactive.js'
import { empty, entries, hasOwn, isArray } from '../lib/std.js'

/**
 * Returns `true` when the element is disabled, either directly or via
 * an ancestor `<fieldset disabled>`.
 *
 * @param {Element} node
 * @returns {boolean}
 * @url https://pota.quack.uy/use/form/isDisabled
 */
export const isDisabled = node => node.matches(':disabled')

/**
 * Returns `true` when `node` is a user-editable element — `<input>`,
 * `<textarea>`, `<select>`, or anything inside a `contenteditable`
 * tree. Useful for global key handlers that should stand down when
 * the user is typing.
 *
 * @param {Element | null | undefined} node
 * @returns {boolean}
 * @url https://pota.quack.uy/use/form/isEditable
 */
export const isEditable = node => {
	if (!node) return false
	const tag = node.tagName
	return (
		tag === 'INPUT' ||
		tag === 'TEXTAREA' ||
		tag === 'SELECT' ||
		/** @type {HTMLElement} */ (node).isContentEditable === true
	)
}

/**
 * Focuses the form control that follows `node`, and stops `e` when
 * there is one.
 *
 * @param {Element & { form?: HTMLFormElement | null }} node
 * @param {Pick<Event, 'preventDefault' | 'stopPropagation'>} e
 * @url https://pota.quack.uy/use/form/focusNextInput
 */
export function focusNextInput(node, e) {
	const { form } = node
	if (form) {
		const elements =
			/** @type {HTMLCollectionOf<HTMLElement>} */ (form.elements)

		for (let i = 0; i < elements.length; i++) {
			let element = elements[i]

			if (element === node) {
				element = elements[++i]
				if (element) {
					e.preventDefault()
					e.stopPropagation()
					element.focus()
				}
				break
			}
		}
	}
}

/**
 * Collects the fields of a form into `object`, fields sharing a name
 * into an array.
 *
 * @template {object} [T={}]
 * @param {DOMElement} form - The `<form>`, as an untyped `ref()` gives
 *   it too
 * @param {T} [object] - Object to fill, a new one by default
 * @param {DOMElement | null} [submitter] - Submit button to include
 * @returns {T & Record<string, any>}
 * @url https://pota.quack.uy/use/form/form2object
 */
export function form2object(
	form,
	object = empty(),
	submitter = undefined,
) {
	const formData = new FormData(
		/** @type {HTMLFormElement} */ (form),
		/** @type {HTMLElement} */ (submitter),
	)
	for (const [key, value] of formData) {
		if (hasOwn(object, key)) {
			const entry = object[key]
			isArray(entry)
				? entry.push(value)
				: (object[key] = [object[key], value])
		} else {
			object[key] = value
		}
	}

	return object
}

/**
 * Writes the values of `object` into the fields of a form, matched by
 * name.
 *
 * @param {ParentNode} form
 * @param {object} object
 * @url https://pota.quack.uy/use/form/object2form
 */
export function object2form(form, object) {
	for (const [name, value] of entries(object)) {
		const fields =
			/** @type {NodeListOf<HTMLInputElement & { options?: HTMLOptionsCollection }>} */ (
				form.querySelectorAll('[name=' + name + ']')
			)

		for (const field of fields) {
			switch (field.type) {
				case 'checkbox':
					field.checked = !!value
					break
				case 'radio':
					field.checked = field.value === value
					break
				default: {
					if (field.options) {
						for (const option of field.options) {
							if (value.indexOf(option.value) !== -1)
								option.selected = true
						}
					} else {
						field.value = value
					}
				}
			}
		}
	}
}

/**
 * Ref function: clicking the element focuses the first focusable
 * descendant input/button/select/textarea/contenteditable.
 *
 * @param {DOMElement} node
 * @url https://pota.quack.uy/use/form/clickFocusChildrenInput
 */
export const clickFocusChildrenInput = node => {
	addEvent(node, 'click', e => {
		const focusable = /** @type {HTMLElement | null} */ (
			node.querySelector(
				'input:not([type=hidden]), button, select, textarea, [contenteditable]',
			)
		)
		focusable?.focus()
	})
}

/**
 * Ref function: pressing Enter moves focus to the next form element.
 *
 * @param {HTMLInputElement} node
 * @url https://pota.quack.uy/use/form/enterFocusNext
 */
export const enterFocusNext = node => {
	addEvent(node, 'keydown', e => {
		if (e.code === 'Enter' || e.code === 'NumpadEnter') {
			focusNextInput(node, e)
		}
	})
}

/**
 * Ref function: blocks Enter key from submitting / inserting a
 * newline by calling `preventDefault` and `stopPropagation`.
 *
 * @param {DOMElement} node
 * @url https://pota.quack.uy/use/form/preventEnter
 */
export const preventEnter = node => {
	addEvent(node, 'keydown', e => {
		if (e.code === 'Enter' || e.code === 'NumpadEnter') {
			e.preventDefault()
			e.stopPropagation()
		}
	})
}

/**
 * Ref function: makes a textarea grow/shrink to fit its content (and
 * parent) on `input`, `focus`, and `blur`.
 *
 * @param {HTMLTextAreaElement} node
 * @url https://pota.quack.uy/use/form/sizeToInput
 */
export const sizeToInput = node => {
	// initial size
	setElementStyle(node, 'height', node.scrollHeight + 'px')
	setElementStyle(node, 'overflow', 'hidden')

	/* it resize to content or to container */
	function resizeToContainer() {
		resizeToContent()

		// if the parent is still bigger, then size to parent
		const { parentNode, scrollHeight } = node

		const size =
			scrollHeight > /** @type {Element} */ (parentNode).clientHeight
				? scrollHeight
				: /** @type {Element} */ (parentNode).clientHeight

		setElementStyle(node, 'height', 'auto')
		setElementStyle(node, 'height', size + 'px')
	}
	/* it resize to content exclusively */
	function resizeToContent() {
		setElementStyle(node, 'height', 'auto')
		setElementStyle(node, 'height', node.scrollHeight + 'px')
	}
	addEvent(node, 'input', resizeToContainer)
	addEvent(node, 'focus', resizeToContainer)

	// this allows to _ungrow_ siblings
	addEvent(node, 'blur', resizeToContent)
}
