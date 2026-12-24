// CONSTANTS

import {
	$isClass,
	$isComponent,
	$isDerived,
	$isMap,
	NS,
} from '../constants.js'

// LIB

import {
	unwrapArray,
	freeze,
	isArray,
	iterator,
	nothing,
	resolved,
	stringify,
	toArray,
	flatToArray,
	toValues,
	isFunction,
} from '../lib/std.js'

import { DEV } from '../lib/dev.js'

import {
	createElement,
	createElementNS,
	createTextNode,
	document,
	DocumentFragment,
	getDocumentForElement,
	head,
	importNode,
	isConnected,
	querySelector,
	toDiff,
} from '../use/dom.js'

import {
	addAdoptedStyleSheet,
	removeAdoptedStyleSheet,
} from '../use/css.js'

// REACTIVE

import {
	cleanup,
	context,
	effect,
	owned,
	root,
	signal,
	untrack,
	markComponent,
	useSuspense,
} from '../lib/reactive.js'

import { onFixes, ready } from './scheduler.js'

// PROPERTIES / ATTRIBUTES

import { assignProps } from './props/@main.js'
import { propsPlugin } from './props/plugin.js'

// STATE

const useXMLNS = context()

// COMPONENTS

/**
 * Used by the regular JSX transform, as `<>...</>` or
 * `<Fragment>...</Fragment>`.
 *
 * @type {ParentComponent}
 * @url https://pota.quack.uy/Fragment
 */
export const Fragment = props => props.children

/**
 * Creates components for things. When props argument is given, the
 * props become fixed. When props argument is ommited, it allows you
 * to keep calling the returned function with new props. Returns a
 * function because we need to render from parent to children instead
 * of from children to parent. This allows to properly set the
 * reactivity tree (think of nested effects that clear inner effects,
 * context, etc).
 *
 * @type {{
 * 	<T extends string | Function | Element | object | symbol>(
 * 		value: T,
 * 	): (props?: Partial<ComponentProps<T>>) => JSX.Element
 * 	<T extends keyof JSX.IntrinsicElements>(
 * 		value: T,
 * 		props: ComponentProps<T> & { [K: `data-${string}`]: unknown },
 * 	): (props?: Partial<ComponentProps<T>>) => JSX.Element
 * 	<T extends string | Function | Element | object | symbol, P>(
 * 		value: string extends T ? T : never,
 * 		props: P,
 * 	): (props?: Partial<P>) => JSX.Element
 * 	<T extends Function | Element | object | symbol, P>(
 * 		value: T,
 * 		props: P,
 * 	): (props?: Partial<P>) => JSX.Element
 * }}
 * @url https://pota.quack.uy/Component
 */
export const Component = (value, props = undefined) => {
	if (value === Fragment) {
		return /** @type {(props?: object) => JSX.Element} */ (
			/** @type {unknown} */ (
				/** @type {{ children: JSX.Element }} */ (
					/** @type {unknown} */ (props)
				).children
			)
		)
	}

	/** DEV: freeze props so isnt directly writable */
	DEV && freeze(props)

	/** Create a callable function to pass `props` */
	const component = Factory(value)

	return props === undefined
		? component
		: markComponent(propsOverride => {
				const merged = propsOverride
					? {
							.../** @type {object} */ (props),
							...propsOverride,
						}
					: props
				DEV && propsOverride && freeze(merged)
				return component(merged)
			})
}

/**
 * Creates a component that could be called with a props object
 *
 * @template T
 * @param {string | Function | Element | object | symbol} value -
 *   Component value
 * @returns {(props?: JSX.Props<T>) => JSX.Element}
 */
function Factory(value) {
	switch (typeof value) {
		case 'string': {
			// string component, 'div' becomes <div>
			return markComponent(props => createTag(value, props))
		}
		case 'function': {
			return $isComponent in value
				? /** @type {(props?: JSX.Props<T>) => JSX.Element} */ (value)
				: $isClass in value
					? markComponent(props =>
							createClass(
								/** @type {{ new (props: any): JSX.ElementClass }} */ (
									value
								),
								props,
							),
						)
					: markComponent(
							/** @type {(props?: JSX.Props<T>) => JSX.Element} */ (value),
						)
		}
		default: {
			if (value instanceof Element) {
				// node component <div>
				return markComponent(props => createNode(value, props))
			}

			// creates anything
			return markComponent(() => value)
		}
	}
}

/**
 * Creates a x/html element from a tagName
 *
 * @template {JSX.Props<{ xmlns?: string; is?: string }>} P
 * @param {string} tagName
 * @param {P} props
 * @returns {Element} Element
 */
function createTag(tagName, props = nothing) {
	/**
	 * Namespace, use props xmlns or special case svg, math, etc in case
	 * of missing xmlns attribute
	 */
	const xmlns = props.xmlns || NS[tagName]

	return withXMLNS(
		xmlns,
		xmlns =>
			createNode(
				xmlns
					? createElementNS(xmlns, tagName, { is: props.is })
					: createElement(tagName, { is: props.is }),
				props,
			),
		tagName,
	)
}

/** @type {boolean} */
let usedXML

/**
 * Ensures children inherit the right namespace as elements are
 * created.
 *
 * @template T
 * @param {string} xmlns
 * @param {(xmlns: string) => T} fn
 * @param {string} [tagName]
 * @returns {T}
 */
function withXMLNS(xmlns, fn, tagName) {
	if (!usedXML) {
		if (!xmlns) {
			return fn(xmlns)
		}
		usedXML = true
	}

	const nsContext = useXMLNS()

	if (xmlns && xmlns !== nsContext) {
		// the xmlns changed, use the new xmlns
		return /** @type {T} */ (useXMLNS(xmlns, () => fn(xmlns)))
	}

	/**
	 * `foreignObject` children are created with html xmlns (default
	 * browser behaviour)
	 */
	if (nsContext && tagName === 'foreignObject') {
		return /** @type {T} */ (useXMLNS(NS.html, () => fn(nsContext)))
	}

	return fn(nsContext)
}

// PARTIALS

/**
 * Turns string markup into DOM nodes using the provided namespace.
 *
 * @param {string} content
 * @param {string} [xmlns]
 * @returns {Element | DocumentFragment}
 */
function parseXML(content, xmlns) {
	const template = xmlns
		? createElementNS(xmlns, 'template')
		: createElement('template')

	template.innerHTML = content

	// xml
	let tlpContent = template.content
	if (!tlpContent) {
		const childNodes = template.childNodes
		if (childNodes.length === 1) {
			return template.firstChild
		}

		tlpContent = new DocumentFragment()
		tlpContent.append(...childNodes)
		return tlpContent
	}

	return tlpContent.childNodes.length === 1
		? tlpContent.firstChild
		: tlpContent
}

/**
 * Creates an instance of a class component and handles lifecycle
 * methods
 *
 * @param {{ new (props: any): JSX.ElementClass }} value - The class
 *   constructor
 * @param {JSX.Props<unknown>} props - Props to pass to the class
 *   constructor
 * @returns {JSX.Element} The rendered output
 */
function createClass(value, props = nothing) {
	const i = new value(props)
	i.props = { ...(i.props || nothing), ...props }
	DEV && freeze(i.props)
	i.ready && ready(() => i.ready())
	i.cleanup && cleanup(() => i.cleanup())
	return i.render(i.props)
}

/**
 * Wraps values for JSX runtime helpers, ensuring we always return a
 * component function.
 *
 * @template T
 * @param {string | Function | Element | object | symbol} value
 * @returns {(props?: JSX.Props<T>) => JSX.Element}
 */
export function createComponent(value) {
	const component = Factory(value)

	return (props = nothing) => {
		/** DEV: freeze props so isnt directly writable */
		DEV && freeze(props)
		return markComponent(() => component(props))
	}
}

/**
 * @param {string} content
 * @param {{ x?: string; i?: number }} [options]
 * @returns {(assign?: (node: Node) => void) => JSX.Element}
 */
export function createPartial(content, options = nothing) {
	let clone = () => {
		const node = withXMLNS(options.x, xmlns =>
			parseXML(content, xmlns),
		)

		clone =
			'i' in options
				? importNode.bind(null, node, true)
				: node.cloneNode.bind(node, true)
		return clone()
	}

	return assign =>
		markComponent(() => assignPartialProps(clone(), assign, options))
}

/**
 * @param {Element | DocumentFragment} node
 * @param {((node: Node) => void) | undefined} assign - Compiled walk
 *   that navigates the cloned tree and applies the props
 * @param {{ x?: string; i?: number }} options
 * @returns {JSX.Element}
 */
function assignPartialProps(node, assign, options) {
	if (assign) {
		/**
		 * `withXMLNS` without a namespace is a pass-through (`assign`
		 * ignores the argument) — skip the closure on the common path
		 */
		options.x
			? withXMLNS(options.x, () => assign(node))
			: assign(node)
	}

	return node instanceof DocumentFragment
		? toArray(node.childNodes)
		: node
}

/**
 * Assigns props to an element and creates its children
 *
 * @template T
 * @param {Element} node - Element to assign props to
 * @param {JSX.Props<T>} props - Props to assign
 * @returns {Element} The element with props assigned
 */
function createNode(node, props = nothing) {
	props && assignProps(node, props)

	return node
}

/**
 * Creates the children for a parent
 *
 * @template T
 * @param {Element | DocumentFragment} parent
 * @param {JSX.Element | ((...unknonwn) => T)} child
 * @param {boolean} [relative]
 * @param {Text} [prev]
 * @param {true} [isComponent]
 * @returns {JSX.Element}
 */
export function createChildren(
	parent,
	child,
	relative,
	prev,
	isComponent,
) {
	switch (typeof child) {
		// string/number
		case 'string':
		case 'number': {
			/**
			 * `prev` may be the placeholder of a previous function child
			 * that the function-branch cleanup already detached on this
			 * same re-run — writing into it would render nowhere. Reuse
			 * only nodes still in a tree (`parentNode` instead of
			 * `isConnected` so text inside detached fragments, e.g.
			 * `toHTML`, keeps the fast path).
			 */
			if (prev instanceof Text && prev.parentNode) {
				prev.nodeValue = /** @type string */ (child)
				return prev
			}

			/**
			 * The text node could be created by just doing
			 * `parent.textContent = value` when the parent node has no
			 * children.
			 */
			if (!relative && parent.childNodes.length === 0) {
				parent.textContent = /** @type string */ (child)
				return parent.firstChild
			}

			return insertNode(parent, createTextNode(child), relative)
		}

		case 'function': {
			// component
			if ($isComponent in child) {
				return createChildren(
					parent,
					untrack(/** @type {() => JSX.Element} */ (child)),
					relative,
					undefined,
					true,
				)
			}

			// signal/memo/external/user provided function
			// needs placeholder to stay in position
			parent = createPlaceholder(parent, relative)

			// For - TODO move this to the `For` component
			if ($isMap in child) {
				effect(() => {
					// @ts-expect-error freaking typescript
					child(child => createChildren(parent, child, true))
				})
				// map has own dom removal
			} else {
				let node = []

				// `Derived` while pending. The renderer's other thenable
				// branch lives under `case 'object'` and never sees
				// these because `typeof derived === 'function'`. Register
				// with the active Suspense so the fallback shows until
				// the derived first resolves. `d.then` is multi-consumer,
				// so a user `await d` later won't clobber our
				// registration. `cleanup(remove)` covers dispose; `remove`
				// is idempotent so the two paths are safe to converge.
				if ($isDerived in child) {
					const d = /** @type {Derived<unknown>} */ (child)
					const remove = useSuspense().add()
					cleanup(remove)
					d.then(remove)
				}

				effect(() => {
					// maybe a signal (at least a function) so needs an effect
					node = toDiff(
						node,
						/** @type {DOMElement[]} */ (
							flatToArray(
								createChildren(
									parent,
									/** @type {() => JSX.Element} */ (child)(),
									true,
									node[0],
								),
							)
						),
						true,
					)
				})

				cleanup(() => {
					// console.log('clearing parent and node', parent, node)
					if (parent.isConnected || node[0]?.isConnected) {
						toDiff(node)
						// @ts-expect-error freaking typescript
						/** @type {Element} */ parent.remove()
					}
				})
			}

			/**
			 * A placeholder is created and added to the document but doesnt
			 * form part of the children. The placeholder needs to be
			 * returned so it forms part of the group of children. If
			 * children are moved and the placeholder is not moved with
			 * them, then, whenever children update these will be at the
			 * wrong place. wrong place: where the placeholder is and not
			 * where the children were moved to
			 */
			return parent
		}

		case 'object': {
			// Node/DocumentFragment
			if (child instanceof Node) {
				/**
				 * DocumentFragment are special as only the children get added
				 * to the document and the document becomes empty. If we dont
				 * insert them 1 by 1 then we wont have a reference to them
				 * for deletion on cleanup with node.remove()
				 */
				if (child instanceof DocumentFragment) {
					return createChildren(
						parent,
						toArray(child.childNodes),
						relative,
					)
				}
				return insertNode(
					parent,
					/** @type Element */ (child),
					relative,
				)
			}

			// children/fragments
			if (isArray(child)) {
				return child.length === 1
					? createChildren(parent, child[0], relative)
					: child.map(child =>
							createChildren(parent, child, relative),
						)
			}

			/**
			 * The value is `null`, as in {null} or like a show returning
			 * `null` on the falsy case
			 */
			if (child === null || child === nothing) {
				return undefined
			}

			// async values
			if ('then' in child) {
				const remove = useSuspense().add()

				const value = signal(undefined)

				child.then(
					owned(result => {
						if (isComponent && isFunction(result)) {
							markComponent(result)
						}

						value.write(result)
						remove()
					}, remove),
					owned(err => {
						remove()
						throw err
					}, remove),
				)

				return createChildren(parent, value.read, relative)
			}

			// iterable/Map/Set/NodeList
			if (iterator in child) {
				/**
				 * For some reason this breaks with a node list in the
				 * `Context` example of the `html` docs section.
				 *
				 *     return toArray(child.values(), child =>
				 *     	createChildren(parent, child, relative),
				 *     )
				 */
				return createChildren(parent, toValues(child), relative)
			}

			// CSSStyleSheet
			if (child instanceof CSSStyleSheet) {
				/**
				 * Custom elements wont report a document unless is already
				 * connected. So our stylesheet would end on the main document
				 * instead of the shadowRoot
				 */
				onFixes(() => {
					if (isConnected(parent)) {
						const doc = getDocumentForElement(parent)
						addAdoptedStyleSheet(doc, child)

						cleanup(() => removeAdoptedStyleSheet(doc, child))
					}
				})

				return undefined
			}

			// object.toString fancy objects
			return createChildren(
				parent,
				// Object.create(null) would fail to convert to string
				'toString' in child ? child.toString() : stringify(child),
				relative,
			)
		}
		case 'undefined': {
			return undefined
		}
		case 'boolean': {
			// Dynamic booleans (e.g. from `cond && <span/>` short-
			// circuits) render as nothing. Literal booleans in markup
			// are filtered out at compile time by the Babel preset
			// (babel-preset/transform/children.js), so compile-time
			// and runtime behavior stay consistent.
			return undefined
		}
		default: {
			// bigint/symbol/catch all
			// toString() is needed for `Symbol`
			return createChildren(parent, child.toString(), relative)
		}
	}
}

propsPlugin(
	'children',
	(node, propValue) => {
		createChildren(node, propValue)
	},
	false,
)

/**
 * Creates placeholder to keep nodes in position
 *
 * @param {Element | DocumentFragment} parent
 * @param {boolean} [relative]
 * @returns {Element} The placeholder element
 */
const createPlaceholder = (parent, relative) =>
	insertNode(parent, createTextNode(''), relative)

/**
 * Adds the element to the document
 *
 * @param {Element | DocumentFragment | ChildNode} parent
 * @param {Element} node
 * @param {boolean} [relative]
 * @returns {Element} The inserted node
 */
function insertNode(parent, node, relative) {
	// special case `head`
	if (parent === head) {
		const name = node.tagName

		// search for tags that should be unique
		let prev
		if (name === 'TITLE') {
			prev = querySelector(head, 'title')
		} else if (name === 'META') {
			prev =
				querySelector(
					head,
					'meta[name="' + node.getAttribute('name') + '"]',
				) ||
				querySelector(
					head,
					'meta[property="' + node.getAttribute('property') + '"]',
				)
		} else if (
			name === 'LINK' &&
			/** @type HTMLLinkElement */ (node).rel === 'canonical'
		) {
			prev = querySelector(head, 'link[rel="canonical"]')
		}

		// replace old node if there's any
		prev ? prev.replaceWith(node) : parent.appendChild(node)
	} else {
		// maybe use relative ? parent.before(node) : parent.appendChild(node)

		relative
			? parent.parentNode.insertBefore(node, parent)
			: parent.appendChild(node)
	}

	return node
}

// RENDERING

/**
 * WARNINGS Removal of the element on where you render/insert into,
 * wont cause disposal of what you render/insert.
 */

/**
 * Inserts children into a parent
 *
 * @param {JSX.Element} children - Thing to render
 * @param {Element | DocumentFragment | null} [parent] - Mount point,
 *   defaults to document.body (a `ShadowRoot` is a
 *   `DocumentFragment`)
 * @param {{ clear?: boolean; relative?: boolean }} [options] -
 *   Mounting options
 * @returns {() => void} Disposer
 * @url https://pota.quack.uy/render
 */
export function render(children, parent, options = nothing) {
	const dispose = root(dispose => {
		insert(
			Factory(isFunction(children) ? children : () => children),
			parent,
			options,
		)
		return dispose
	})

	// run dispose when the parent scope disposes
	cleanup(dispose)

	return dispose
}

/**
 * @param {JSX.Element} children - Thing to render
 * @param {Element | DocumentFragment | null} [parent] - Mount point,
 *   defaults to `document.body` (a `ShadowRoot` is a
 *   `DocumentFragment`)
 * @param {{ clear?: boolean; relative?: boolean }} [options] -
 *   Mounting options
 * @returns {JSX.Element}
 * @url https://pota.quack.uy/insert
 */
export function insert(
	children,
	parent = document.body,
	options = nothing,
) {
	if (options.clear && parent) parent.textContent = ''

	let node

	cleanup(() => toDiff(flatToArray(node)))

	node = createChildren(parent, children, options.relative)

	return node
}

/**
 * Creates and returns HTML Elements for `children`
 *
 * @param {JSX.Element} children
 * @returns {ChildNode | NodeListOf<ChildNode>}
 * @url https://pota.quack.uy/toHTML
 */
export function toHTML(children) {
	/**
	 * DocumentFragment is transformed to an `Array` of `Node/Element`,
	 * that way we can keep a reference to the nodes. Because when the
	 * DocumentFragment is used, it removes the nodes from the
	 * DocumentFragment and then we will lose the reference.
	 */

	return unwrapArray(toHTMLFragment(children).childNodes)
}

/* @type {typeof context & { toHTML: typeof toHTML }} */
// @ts-expect-error freaking typescript
context.toHTML = toHTML

/**
 * Creates and returns a DocumentFragment for `children`
 *
 * @param {JSX.Element} children
 * @returns {DocumentFragment}
 * @url https://pota.quack.uy/toHTML
 */
export function toHTMLFragment(children) {
	const fragment = new DocumentFragment()
	createChildren(fragment, children)

	return fragment
}
