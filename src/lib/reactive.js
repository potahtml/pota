import { $isClass, $isComponent, $isMap } from '../constants.js'

import {
	emptyArray,
	equals,
	flatNoArray,
	flatToArray,
	getValue,
	isArray,
	isFunction,
	isPromise,
	queueMicrotask,
	removeFromArray,
	resolved,
	withResolvers,
	toArray,
	toEntries,
} from './std.js'

// solid

import { createReactiveSystem } from './solid.js'
import { toDiff } from '../use/dom.js'

const {
	action,
	asyncTracking,
	batch,
	catchError,
	cleanup,
	context,
	createSuspenseContext,
	derived,
	effect,
	listener,
	memo,
	on,
	owned,
	owner,
	root,
	Root,
	runWithOwner,
	signal,
	syncEffect,
	untrack,
	useSuspense,
	withValue,
} = createReactiveSystem()

export {
	action,
	asyncTracking,
	batch,
	catchError,
	cleanup,
	context,
	createSuspenseContext,
	derived,
	effect,
	listener,
	memo,
	on,
	owned,
	owner,
	root,
	Root,
	runWithOwner,
	signal,
	syncEffect,
	untrack,
	useSuspense,
	withValue,
	createReactiveSystem,
}

/**
 * A self contained signal function, when an argument is present it
 * writes to the signal, when theres no argument it reads the signal.
 *
 * @template T
 * @param {T} [value] - Optional initial value
 * @returns {SignalFunction<T>}
 */
export function signalFunction(value) {
	const s = signal(value)
	// @ts-expect-error
	return (...args) => (args.length ? s.write(args[0]) : s.read())
}

/**
 * To set and read refs. To use in ref attribute.
 *
 * @template {DOMElement} T
 * @returns {SignalFunction<T>}
 * @url https://pota.quack.uy/ref
 */
export const ref = () => signalFunction()

/**
 * Runs a function inside an effect if value is a function
 *
 * @param {unknown} value
 * @param {(value: unknown, prev?: unknown) => unknown} fn
 */
export function withPrevValue(value, fn) {
	if (isFunction(value)) {
		let prev
		effect(() => {
			const val = getValue(value)
			fn(val, prev)
			prev = val
		})
	} else {
		fn(value)
	}
}

/**
 * Returns `true` when all derived has been resolved
 *
 * @template {Derived<any>} T
 * @param {...T} args
 * @returns {boolean}
 * @url https://pota.quack.uy/isResolved
 */
export function isResolved(...args) {
	return !args.some(x => !x.resolved())
}

/**
 * Creates an asynchronously effect
 *
 * @param {(currentRunningEffect: Promise<any>) => any} fn - A
 *   function that receives a `currentRunningEffect` that should be
 *   awaited for when wanting to run effects synchronously, that's it
 *   one effect after another.
 * @returns {void}
 * @url https://pota.quack.uy/asyncEffect
 */
export function asyncEffect(fn) {
	/** @type {Promise<any>[]} */
	const queue = []
	effect(() => {
		/** @type {PromiseWithResolvers<void>} */
		const { promise, resolve } = withResolvers()

		queue.push(promise)

		function onDone() {
			removeFromArray(queue, promise)
			resolve()
		}

		const result = fn(
			queue.length === 1 ? undefined : queue[queue.length - 2],
		)

		// a sync `fn` (non-thenable return) is already done
		isPromise(result) ? resolved(result, onDone) : onDone()
	})
}

/**
 * Same as signal but writing to it patches current data. To be used
 * to patch a signal array with data that comes from a server without
 * losing references to what its already there avoiding a store.
 *
 * Items are matched by `id` — give every item an `id` for reliable
 * reference reuse. Items without an `id` all match the first id-less
 * stale item (`undefined === undefined`), so an id-less item keeps
 * its reference only when it deep-equals that first item.
 *
 * @template {{ id?: string | number; [key: string]: any }[]} T
 * @param {T} initialValue
 * @param {SignalOptions<T>} [options]
 * @returns {Signal<T>}
 * @url https://pota.quack.uy/externalSignal
 */
export function externalSignal(initialValue, options) {
	const s = signal(initialValue, options)
	const baseWrite = s.write

	return {
		read: s.read,
		update: s.update,
		write: fresh => {
			const r = /** @type {T} */ ([])

			const stale = untrack(s.read)

			/**
			 * Index stale by `id` once — first occurrence wins, matching
			 * what `stale.find` did for duplicate ids and preserving the
			 * documented id-less contract (every `undefined` id matches
			 * the first id-less stale item).
			 */
			const staleById = new Map()
			for (let i = 0; i < stale.length; i++) {
				const before = stale[i]
				if (!staleById.has(before.id)) {
					staleById.set(before.id, before)
				}
			}

			for (const after of fresh) {
				const before = staleById.get(after.id)

				equals(before, after) ? r.push(before) : r.push(after)
			}
			return baseWrite(r)
		},
	}
}

/** @param {() => unknown} fn */
export const microtask = fn => queueMicrotask(owned(fn))

// MAP

class Row extends Root {
	runId = 0
	// run-scoped stamps mirroring `unsort`/`sorted` membership in the
	// reorder phase — O(1) instead of `includes` scans; valid only
	// while `=== runId`, like `runId` itself is for liveness
	unsortMark = 0
	sortedMark = 0
	item
	index
	isDupe
	nodes
	indexSignal = null
	_begin = null
	_end = null
	_fn
	reactiveIndex
	constructor(item, index, fn, isDupe, reactiveIndex) {
		// Row IS its own Root — no separate root() / Root allocation.
		super(owner())

		this.item = item
		this.index = index
		this.isDupe = isDupe
		this._fn = fn
		this.reactiveIndex = reactiveIndex

		// Run init with `this` as the active owner so any
		// effects/cleanups created inside attach to this Row.
		runWithOwner(this, () => this.rowInit())
	}
	rowInit() {
		if (this.reactiveIndex) {
			this.indexSignal = signal(this.index)
			/** @type JSX.Element[] */
			this.nodes = this._fn(this.item, this.indexSignal.read)
		} else {
			/** @type JSX.Element[] */
			this.nodes = this._fn(this.item, this.index)
		}
	}

	// Default disposal path — also remove DOM nodes. Used by
	// mapper.dispose(row) and by parent owner cascades.
	dispose() {
		this.remove()
		super.dispose()
	}

	// mapper.clear() path — the parent has already detached all rows
	// in one batch (toDiff fast-clear), so skip per-row remove() and
	// just clean up reactivity.
	disposeKeepingNodes() {
		super.dispose()
	}

	updateIndex(index) {
		if (this.index !== index) {
			this.index = index // save sort order
			if (this.indexSignal) {
				this.indexSignal.write(index)
			}
		}
	}
	begin() {
		if (this._begin === null) {
			this.getBegin(this.nodes)
		}
		return this._begin
	}
	getBegin(nodes) {
		if (isArray(nodes)) {
			return this.getBegin(nodes[0])
		}
		this._begin = nodes
	}
	end() {
		if (this._end === null) {
			this.getEnd(this.nodes)
		}
		return this._end
	}
	getEnd(nodes) {
		if (isArray(nodes)) {
			return this.getEnd(nodes[nodes.length - 1])
		}
		this._end = nodes
	}
	/** @returns {DOMElement[]} */
	nodesForRow() {
		const begin = this.begin()
		const end = this.end()

		const nodes = [begin]

		let nextSibling = begin
		while (nextSibling !== end) {
			nextSibling = nextSibling.nextSibling
			nodes.push(nextSibling)
		}

		return nodes
	}
	remove() {
		this.nodesForRow().forEach(node => node.remove())
	}
}

/**
 * Reactive Map
 *
 * @type {{
 * 	<T>(
 * 		list: Each<T>,
 * 		callback: (item: T, index: () => number) => JSX.Element,
 * 		noSort: boolean | undefined,
 * 		fallback: JSX.Element | undefined,
 * 		reactiveIndex: true,
 * 	): (fn?: Function) => JSX.Element
 * 	<T>(
 * 		list: Each<T>,
 * 		callback: (item: T, index: number) => JSX.Element,
 * 		noSort?: boolean,
 * 		fallback?: JSX.Element,
 * 		reactiveIndex?: boolean,
 * 	): (fn?: Function) => JSX.Element
 * }}
 * @url https://pota.quack.uy/map
 */
export const map = (
	list,
	callback,
	noSort,
	fallback,
	reactiveIndex,
) => {
	const cache = new Map()
	const duplicates = new Map() // for when caching by value is not possible [1, 2, 1, 1, 1]

	let runId = 0

	/** @type Row[] */
	let rows = []
	/** @type Row[] */
	let prev = []

	function clear() {
		toDiff(flatToArray(prev.map(item => item.nodes)), [], true)

		for (const row of prev) {
			row.disposeKeepingNodes()
		}
		cache.clear()
		duplicates.clear()

		rows.length = 0
		prev.length = 0
	}

	// to get rid of all nodes when parent disposes
	cleanup(clear)

	function dispose(row) {
		// delete from cache
		if (!row.isDupe) {
			cache.delete(row.item)
		} else {
			const arr = duplicates.get(row.item)
			arr.length === 1
				? duplicates.delete(row.item)
				: removeFromArray(arr, row)
		}

		row.dispose()
	}

	/**
	 * @param {Function} [fn]
	 * @returns {JSX.Element}
	 */
	function mapper(fn) {
		const cb = fn
			? (item, index) => fn(callback(item, index), index)
			: callback

		const value = getValue(list) || emptyArray

		runId++

		rows = []

		/**
		 * `toEntries` allows iterating objects/Maps/Sets as if they
		 * were arrays. Arrays iterate positions directly — the entries
		 * iterator would allocate an `[index, item]` tuple per item
		 * per loop on the hottest path.
		 */
		const isArr = isArray(value)
		const entries = isArr ? value : toArray(toEntries(value))

		// all has been replaced?
		if (prev.length) {
			let clearit = true
			for (let i = 0; i < entries.length; i++) {
				if (cache.get(isArr ? entries[i] : entries[i][1])) {
					clearit = false
					break
				}
			}

			if (clearit) {
				clear()
			}
		}

		const hasPrev = prev.length

		for (let i = 0; i < entries.length; i++) {
			const item = isArr ? entries[i] : entries[i][1]
			const index = isArr ? i : entries[i][0]
			let row = hasPrev ? cache.get(item) : undefined

			if (row === undefined) {
				// if the item doesnt exists, create it
				row = new Row(item, index, cb, false, reactiveIndex)
				cache.set(item, row)
			} else if (row.runId === runId) {
				// a map will save only 1 of any primitive duplicates, say: [1, 1, 1, 1]
				// if the saved value was already used on this run, create a new one
				let dupes = duplicates.get(item)
				if (!dupes) {
					dupes = []
					duplicates.set(item, dupes)
				}
				for (const dupe of dupes) {
					if (dupe.runId !== runId) {
						row = dupe
						break
					}
				}
				if (row.runId === runId) {
					row = new Row(item, index, cb, true, reactiveIndex)
					dupes.push(row)
				}
			}

			row.runId = runId // mark used on this run
			row.updateIndex(index) // Update existing row's index (reactive if needed)
			rows.push(row)
		}

		// fast clear
		if (rows.length === 0) {
			hasPrev && clear()
			prev = rows
			if (fallback) {
				// `fn` is only provided by the renderer's <For> mount
				// (it materializes children into the parent); direct
				// map() calls pass no `fn` — return the fallback value
				// itself, nothing was rendered so theres nothing to diff
				if (!fn) {
					return fallback
				}
				const f = fn(fallback)
				cleanup(() => toDiff(flatToArray(f)))
				return f
			}
			return emptyArray
		}

		// sort
		if (hasPrev) {
			// remove rows that arent present on the current run —
			// single write-index compaction instead of indexOf+splice
			// per removed row (O(n·removed))
			let w = 0
			for (let i = 0; i < prev.length; i++) {
				const row = prev[i]
				row.runId !== runId ? dispose(row) : (prev[w++] = row)
			}
			prev.length = w

			// reorder elements
			// `rows.length > 1` because no need for sorting when there are no items
			// `prev.length > 0` to skip sorting on creation as its already sorted
			if (!noSort && rows.length > 1 && prev.length) {
				const unsort = []
				const sorted = []

				// handles append/prepend/insert in middle/swap.
				// pushes also stamp the row's run-scoped mark so the
				// swap loop tests membership O(1)
				for (let i = 0; i < prev.length && i < rows.length; i++) {
					const row = rows[i]
					if (prev[i] !== row) {
						unsort.push(row)
						row.unsortMark = runId
						for (let i2 = 1; rows.length - i2 > i; i2++) {
							const k = rows.length - i2
							const tail = rows[k]
							if (prev[prev.length - i2] !== tail) {
								unsort.push(tail)
								tail.unsortMark = runId
							} else {
								sorted.push(tail)
								tail.sortedMark = runId
							}
						}
						break
					} else {
						sorted.push(row)
						row.sortedMark = runId
					}
				}

				if (unsort.length) {
					let unsorted = unsort.length
					if (unsorted) {
						if (sorted.length) {
							// handle swap - unsorted rows should move only next to already sorted
							for (const usort of unsort) {
								const before = rows[usort.index - 1]
								const after = rows[usort.index + 1]
								if (
									before &&
									(unsorted === 1 ||
										before.unsortMark !== runId ||
										before.sortedMark === runId)
								) {
									before.end().after(...usort.nodesForRow())
									sorted.push(usort)
									usort.sortedMark = runId
									unsorted--
								} else if (
									after &&
									(unsorted === 1 ||
										after.unsortMark !== runId ||
										after.sortedMark === runId)
								) {
									after.begin().before(...usort.nodesForRow())
									sorted.push(usort)
									usort.sortedMark = runId
									unsorted--
								}
							}
						}
						if (unsorted) {
							// handles all other cases
							// best for any combination of: push/pop/shift/unshift/insertion/deletion
							// must check in reverse as on creation stuff is added to the end
							let current = rows[rows.length - 1]
							for (let i = rows.length - 1; i > 0; i--) {
								const previous = rows[i - 1]
								if (
									current.begin().previousSibling !== previous.end()
								) {
									current.begin().before(...previous.nodesForRow())
								}
								current = previous
							}
						}
					}
				}
			}
		}

		// save sorted list
		prev = rows

		// return external representation
		return rows.map(item => item.nodes)
	}
	mapper[$isMap] = undefined
	return mapper
}

/**
 * Resolves and returns `children` in a memo. A memo in a memo, so
 * reactivity on the inner memo doesnt trigger reactivity outside.
 *
 * @template {JSX.Element} T
 * @param {T | (() => T)} fn
 * @returns {SignalAccessor<Resolved<T>>}
 * @url https://pota.quack.uy/resolve
 */
export function resolve(fn) {
	const children = isFunction(fn)
		? memo(/** @type {() => T} */ (fn))
		: () => fn
	return memo(() => unwrap(children()))
}

/**
 * Recursively unwrap children functions
 *
 * @template T
 * @param {T} children
 * @returns {Resolved<T>}
 * @url https://pota.quack.uy/unwrap
 */
export function unwrap(children) {
	if (isFunction(children)) {
		return unwrap(/** @type {any} */ (children)())
	}

	if (isArray(children)) {
		const childrens = []
		for (let child of children) {
			child = unwrap(child)
			isArray(child)
				? childrens.push(...child)
				: childrens.push(child)
		}
		return /** @type {Resolved<T>} */ (childrens)
	}

	return /** @type {Resolved<T>} */ (children)
}
/**
 * Extend `Pota` and define a `render(){}` method to create a class
 * component. `ready(cb)` and `cleanup(cb)` methods will be registered
 * automatically.
 *
 * JSX props become `Partial<P>` via `JSX.LibraryManagedAttributes` —
 * the renderer merges JSX props on top of the `props` field defaults
 * (see `createClass` in `src/core/renderer.js`), so every individual
 * JSX prop is optional at the call site. Inside `render()`, the
 * parameter is the full `P`.
 *
 * @template {Record<string, unknown>} [P=Record<string, unknown>]
 *   Default is `Record<string, unknown>`
 * @url https://pota.quack.uy/Pota
 */
export class Pota {
	/** @type {P} */
	props
	/** @param {P} props */
	constructor(props) {}
	/** @param {P} props */
	render(props) {}
}
Pota[$isClass] = undefined

/**
 * Returns true if the `value` is a `Component`
 *
 * @param {unknown} value
 * @returns {boolean}
 * @url https://pota.quack.uy/isComponent
 */
export const isComponent = value =>
	isFunction(value) && $isComponent in value

/**
 * Makes of `children` a function. Reactive children will run as is,
 * non-reactive children will run untracked, regular children will
 * just return.
 *
 * @template {JSX.Element | JSX.Element[]} T
 * @param {T} children
 * @returns {(...args: unknown[]) => T}
 * @url https://pota.quack.uy/makeCallback
 */
export function makeCallback(children) {
	/** Shortcut the most used case */
	if (isFunction(children)) {
		// JSX-component children (`<Inner />`) carry `$isComponent`. The
		// renderer untracks marked functions when it inserts them as
		// children, but flow components like `Show`/`Switch` invoke the
		// callback themselves inside a memo, bypassing that path. Mirror
		// the renderer's behavior here so the marked component runs
		// untracked regardless of the call site.
		// User callbacks (`{v => ...}`) are not marked and stay tracked.
		if ($isComponent in children) {
			return markComponent((...args) =>
				untrack(() => children(...args)),
			)
		}
		return markComponent(children)
	}

	/**
	 * When children is an array, as in `>${[0, 1, 2]}<` then children
	 * will end as `[[0, 1, 2]]`, so flat it
	 */
	const childrenMaybeArray = flatNoArray(children)

	return isArray(childrenMaybeArray)
		? markComponent((...args) =>
				/** @type {T} */ (
					childrenMaybeArray.map(child =>
						isFunction(child)
							? $isComponent in child
								? untrack(() => child(...args))
								: child(...args)
							: child,
					)
				),
			)
		: markComponent((...args) =>
				isFunction(childrenMaybeArray)
					? $isComponent in childrenMaybeArray
						? untrack(() => childrenMaybeArray(...args))
						: childrenMaybeArray(...args)
					: childrenMaybeArray,
			)
}

/**
 * Marks a function as a `Component`.
 *
 * Allows to tell a `signal function` from a `component function`.
 * Signals and user functions go in effects, for reactivity.
 * Components and callbacks are untracked and wont go in effects to
 * avoid re-rendering if signals are used in the components body
 *
 * @template {Function} T
 * @param {T} fn
 * @returns {T}
 * @url https://pota.quack.uy/markComponent
 */
export function markComponent(fn) {
	fn[$isComponent] = undefined
	return fn
}

/**
 * Adds an event listener to a node
 *
 * @template {Document | typeof window | DOMElement} TargetElement
 * @template {JSX.EventName} Name
 * @param {TargetElement} node - Element to add the event listener
 * @param {Name} type - The name of the event listener
 * @param {JSX.EventHandler<JSX.EventTypeFor<Name>, TargetElement>} handler
 *   - Function to handle the event
 *
 * @returns {Function} - An `off` function for removing the event
 *   listener
 * @url https://pota.quack.uy/addEvent
 */
export function addEvent(node, type, handler) {
	node.addEventListener(
		type,
		/** @type {EventListenerOrEventListenerObject} */ (
			/** @type unknown */ handler
		),
		!isFunction(handler)
			? /** @type {JSX.EventHandlerOptions} */ (handler)
			: undefined,
	)

	/**
	 * Removes event on tracking scope disposal.
	 *
	 * Situation: the event was added to the `document` or `window`
	 * manually using `addEvent`, say to listen for clicks as a "click
	 * outside". The event needs to be removed when the component that
	 * added it is disposed.
	 */

	return cleanup(() => removeEvent(node, type, handler))
}

/**
 * Removes an event listener from a node
 *
 * @template {Document | typeof window | DOMElement} TargetElement
 * @template {JSX.EventName} Name
 * @param {TargetElement} node - Element to add the event listener
 * @param {Name} type - The name of the event listener
 * @param {JSX.EventHandler<JSX.EventTypeFor<Name>, TargetElement>} handler
 *   - Function to handle the event
 *
 * @returns {Function} - An `on` function for adding back the event
 *   listener
 * @url https://pota.quack.uy/removeEvent
 */
export function removeEvent(node, type, handler) {
	node.removeEventListener(
		type,
		/** @type {EventListenerOrEventListenerObject} */ (
			/** @type unknown */ handler
		),
		!isFunction(handler)
			? /** @type {JSX.EventHandlerOptions} */ (handler)
			: undefined,
	)

	return () => addEvent(node, type, handler)
}

/**
 * It gives a handler an owner, so stuff runs batched on it, and
 * things like context and cleanup work
 *
 * @template {JSX.EventHandler<Event, Element>} T
 * @param {T} handler
 */
export const ownedEvent = handler =>
	'handleEvent' in handler
		? {
				...handler,
				handleEvent: owned(e => handler.handleEvent(e)),
			}
		: owned(handler)
