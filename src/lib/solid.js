import {
	assign,
	call,
	getValue,
	isArray,
	isFunction,
	isPromise,
	noop,
	nothing,
	queueMicrotask,
	removeFromArray,
	Symbol,
	walkParents,
} from './std.js'

import { $isDerived } from '../constants.js'

/**
 * This is so far the core of Solid JS 1.x Reactivity, but ported to
 * classes and adapted to my taste.
 *
 * Adaptation for potas needs include:
 *
 * - Ported to Classes what does fit
 * - Signal has any options
 * - Writing to a signal returns `boolean` to tell if the value changed
 * - Signal is an object that could be used as signal.read/write or
 *   destructuring
 * - Signals can save and won't run functions
 * - `update` function on Signal that could be used to use the old value
 *   to set a new value
 * - The system is wrapped in a `createReactiveSystem` function so many
 *   systems can be run at the same time, for example for the
 *   developer tools context, so dev-tools context doesnt mess up the
 *   real context
 *
 * @url https://www.solidjs.com/
 * @url https://github.com/solidjs/solid
 * @url https://github.com/solidjs/signals
 */

export function createReactiveSystem() {
	const CLEAN = 0
	const STALE = 1
	const CHECK = 2

	// Shared empty-array sentinel for `owned` / `cleanups` slots.
	// Never mutated; addOwned/addCleanups replace it with a fresh
	// array on first write. Stable JSArray slot type lets V8 skip
	// the undefined/single/array polymorphism on the hot Root
	// lifecycle methods.
	const EMPTY = []

	/** @type {undefined | Computation} */
	let Owner

	/** @type {undefined | Computation} */
	let Listener

	/** @type {undefined | Memo[]} */
	let Updates

	/** @type {undefined | any[]} */
	let Effects

	let Time = 0

	const errorHandlerId = Symbol()

	function routeError(node, err) {
		const handler = node?.context?.[errorHandlerId]
		if (handler) handler(err)
		else console.error(err)
	}

	function doRead(o) {
		if (Listener) {
			const observers = o.observers
			const sourceSlot = observers.length

			if (Listener.sources !== EMPTY) {
				Listener.sources.push(o)
				Listener.sourceSlots.push(sourceSlot)
			} else {
				Listener.sources = [o]
				Listener.sourceSlots = [sourceSlot]
			}

			const observerSlot = Listener.sources.length - 1

			if (observers === EMPTY) {
				o.observers = [Listener]
				o.observerSlots = [observerSlot]
			} else {
				observers.push(Listener)
				o.observerSlots.push(observerSlot)
			}
		}
	}

	let _writeTarget

	function _markObservers() {
		const observers = _writeTarget
		for (let i = 0; i < observers.length; i++) {
			const observer = observers[i]
			if (observer.state === 0 /* CLEAN */) {
				observer.queue()
				observer.observers && downstream(observer)
			}

			observer.state = 1 /* STALE */
		}
	}

	function doWrite(o) {
		if (o.observers.length) {
			_writeTarget = o.observers
			runUpdates(_markObservers)
		}
	}

	// ROOT

	class Root {
		/** @type {undefined | Root} */
		owner

		/** @type {Computation[]} */
		owned = EMPTY

		/** @type {Function[]} */
		cleanups = EMPTY

		/** @type {Record<symbol, unknown>} */
		context

		/**
		 * @param {Computation} owner
		 * @param {EffectOptions} [options]
		 */
		constructor(owner, options) {
			if (owner) {
				this.owner = owner

				if (owner.context) {
					this.context = owner.context
				}
			}

			options && assign(this, options)
		}
		/** @param {() => void} fn */
		addCleanups(fn) {
			if (this.cleanups === EMPTY) this.cleanups = [fn]
			else this.cleanups.push(fn)
		}
		/** @param {() => void} fn */
		cleanupCancel(fn) {
			if (this.cleanups !== EMPTY) removeFromArray(this.cleanups, fn)
		}
		/** @param {Computation} value */
		addOwned(value) {
			if (this.owned === EMPTY) this.owned = [value]
			else this.owned.push(value)
		}

		dispose() {
			this.disposeOwned()
			this.doCleanups()
		}

		disposeOwned() {
			const owned = this.owned
			if (owned.length) {
				for (let i = owned.length - 1; i >= 0; i--) {
					owned[i].dispose()
				}
				owned.length = 0
			}
		}

		doCleanups() {
			const cleanups = this.cleanups
			if (cleanups.length) {
				for (let i = cleanups.length - 1; i >= 0; i--) {
					try {
						cleanups[i]()
					} catch (err) {
						routeError(this, err)
					}
				}
				cleanups.length = 0
			}
		}
	}

	// COMPUTATION

	class Computation extends Root {
		state = 1 /* STALE */

		updatedAt = 0

		/** @type {Function | undefined} */
		fn

		// Initialized to the shared `EMPTY` sentinel so V8 sees a
		// stable JSArray slot type from the first read. Without it,
		// each fresh Computation transitions `sources` / `sourceSlots`
		// from undefined to array on its first tracked read, which
		// matches the pattern documented for `observers` /
		// `observerSlots` on `Memo` / `Signal`.
		/** @type {any[]} */
		sources = EMPTY

		/** @type {number[]} */
		sourceSlots = EMPTY

		/**
		 * @param {Computation} owner
		 * @param {Function} fn
		 * @param {EffectOptions} [options]
		 */
		constructor(owner, fn, options) {
			super(owner, options)

			this.fn = fn

			owner && owner.addOwned(this)
		}

		update() {
			this.dispose()

			const time = Time

			try {
				runWith(this.fn, this, this)
			} catch (err) {
				this.state = 1 /* STALE */
				this.disposeOwned()
				this.updatedAt = time + 1
				routeError(this, err)
			}

			if (this.updatedAt < time) {
				this.updatedAt = time
			}
		}

		dispose() {
			if (this.sources && this.sources.length) {
				let source
				let observers
				let index

				let observer
				let slot
				while (this.sources.length) {
					source = this.sources.pop()
					observers = source.observers

					index = this.sourceSlots.pop()

					if (observers && observers.length) {
						observer = observers.pop()
						slot = source.observerSlots.pop()

						if (index < observers.length) {
							observer.sourceSlots[slot] = index
							observers[index] = observer
							source.observerSlots[index] = slot
						}
					}
				}
			}

			super.dispose()

			this.state = 0 /* CLEAN */
		}
		queue() {
			Effects.push(this)
		}
	}

	class Effect extends Computation {
		user = true

		/**
		 * @param {Computation} owner
		 * @param {Function} fn
		 * @param {EffectOptions} [options]
		 */
		constructor(owner, fn, options) {
			super(owner, fn, options)

			Effects ? Effects.push(this) : batch(() => this.update())
		}
	}

	class SyncEffect extends Computation {
		/**
		 * @param {Computation} owner
		 * @param {Function} fn
		 * @param {EffectOptions} [options]
		 */
		constructor(owner, fn, options) {
			super(owner, fn, options)

			batch(() => this.update())
		}
	}

	// SIGNALS

	/** @template in T */
	class Memo extends Computation {
		value

		/**
		 * `true` while the last completed run threw — the held value is
		 * known-stale, so a successful recompute must commit even when
		 * the error path's `updatedAt = time + 1` stamp would discard
		 * it (see `update()`).
		 */
		errored = false

		/** @type {Computation[]} */
		observers = EMPTY

		/** @type {number[]} */
		observerSlots = EMPTY

		/**
		 * @param {Computation} owner
		 * @param {Function} fn
		 * @param {SignalOptions<T>} [options] - Accepts `equals`
		 */
		constructor(owner, fn, options) {
			// Memo extends Computation (EffectOptions) but accepts
			// SignalOptions<T>. Pass undefined to super — Memo
			// applies the signal-specific options itself below.
			super(owner, fn, undefined)

			if (options) {
				assign(this, options)
				if (options.equals === false) {
					this.equals = this.equalsFalse
				}
			}
		}

		read = () => {
			if (this.state === 1 /* STALE */) {
				this.update()
			} else if (this.state === 2 /* CHECK */) {
				const updates = Updates
				Updates = undefined
				runUpdates(() => upstream(this))
				Updates = updates
			}

			doRead(this)

			return this.value
		}

		write(value) {
			if (!this.equals(this.value, value)) {
				this.value = value

				doWrite(this)
			}
		}
		/**
		 * @param {T} a
		 * @param {T} b
		 */
		equals(a, b) {
			return a === b
		}
		/**
		 * @param {T} a
		 * @param {T} b
		 */
		equalsFalse(a, b) {
			return false
		}
		update() {
			this.dispose()

			const time = Time

			try {
				const nextValue = runWith(this.fn, this, this)

				/**
				 * Commit unless a re-entrant newer run already updated
				 * us — except right after an error: the held value is
				 * known-stale, so a successful recompute (e.g. a
				 * same-tick read) commits instead of being discarded.
				 * Diverges from Solid 1.x, which drops the fresh value
				 * until the next source write.
				 */
				if (this.updatedAt <= time || this.errored) {
					this.errored = false
					this.write(nextValue)
					this.updatedAt = time
				}
			} catch (err) {
				this.state = 1 /* STALE */
				this.errored = true
				this.disposeOwned()
				// blocks re-runs via upstream/runTop for the rest of
				// the flush (strict `<` comparisons)
				this.updatedAt = time + 1
				routeError(this, err)
			}
		}
		queue() {
			Updates.push(this)
		}
	}

	/** @template in T */
	class Derived extends Memo {
		value = nothing

		isResolved

		/**
		 * Holds the error of the last failed attempt (rejected promise
		 * or throwing fn) while no newer attempt has started —
		 * `nothing` otherwise. Lets `then()` settle immediately
		 * instead of queueing forever on a derived whose last attempt
		 * failed.
		 */
		rejectedWith = nothing;

		[$isDerived] = true

		/**
		 * Monotonic write token. Bumped on every direct write or fresh
		 * `update()`; recursive resolve steps capture and compare the
		 * current value to detect stale promise resolutions. Was a fresh
		 * `{}` per write — counter avoids the per-update allocation while
		 * preserving identity-via-`===` semantics for the staleness
		 * check.
		 *
		 * @type {number}
		 */
		lastWrite = 0

		/**
		 * @param {Computation} owner
		 * @param {unknown[]} fn
		 */
		constructor(owner, fn) {
			// @ts-expect-error
			super(owner, fn)

			return this.self()
		}

		self() {
			return assign(
				/** @type {SignalFunction<Accessed<T>>} */ (
					/** @type {unknown} */ (...args) => {
						return args.length ? this.write(args[0]) : this.read()
					}
				),
				this,
			)
		}

		resolved = () => {
			this.read() // tracking
			return this.isResolved === null
		}
		_runFn = () => {
			// @ts-expect-error
			this.write(this.fn[0](), this.fn.slice(1))
		}
		update() {
			this.dispose()

			const time = Time

			try {
				this.lastWrite++

				runWith(this._runFn, this, this)
			} catch (err) {
				this.state = 1 /* STALE */
				this.disposeOwned()
				this.updatedAt = time + 1
				// a sync throw settles awaiters too — same hang as a
				// rejected promise otherwise
				this.rejectedWith = err
				this._rejectThens(err)
				routeError(this, err)
			}
		}
		write(nextValue, fns) {
			this.isResolved = undefined
			this.rejectedWith = nothing

			const mine =
				fns === undefined ? ++this.lastWrite : this.lastWrite

			withValue(
				nextValue,
				nextValue => {
					if (Listener || this.lastWrite === mine) {
						if (fns && fns.length) {
							this.write(() => fns[0](nextValue), fns.slice(1))
						} else {
							this.isResolved = null
							this.rejectedWith = nothing

							this.writeNextValue(nextValue)
							this.updatedAt = Time
							// Mark CLEAN so a subsequent read does
							// not re-run the original fn and clobber
							// the user-written value. The update()
							// path already set CLEAN via dispose(),
							// so this is a no-op there.
							this.state = 0 /* CLEAN */

							this._fireThens()
						}
					}
				},
				() => {
					// remove the old value while the promise is resolving
					// to avoid the "Florida - New York City" problem
					this.writeNextValue(nothing)
				},
				undefined,
				err => {
					// a stale rejection (a newer write already started or
					// committed) must not settle awaiters
					if (this.lastWrite === mine) {
						this.rejectedWith = err
						this._rejectThens(err)
					}
				},
			)
		}
		writeNextValue(value) {
			if (!this.equals(this.value, value)) {
				this.value = value

				doWrite(this)
			}
		}

		/**
		 * Thenable surface. Stays defined across commits so consumers can
		 * register more than once: each call to `then` either settles
		 * synchronously (already resolved, or the last attempt failed) or
		 * queues `(resolve, reject)` as a flat pair onto `thenCallbacks`,
		 * drained by `_fireThens` on commit or `_rejectThens` on a failed
		 * attempt. Has to be an instance arrow so `assign(self(), this)`
		 * carries it onto the callable wrapper.
		 *
		 * We resolve with `_unwrap()` rather than `self()`: `self()`
		 * carries `then` onto every fresh wrapper, which makes the
		 * resolved value itself thenable — JS's `await` would recursively
		 * `then` it forever. `_unwrap()` returns the same callable shape
		 * but with `then` stripped, terminating the recursion.
		 */
		then = (resolve, reject) => {
			// `resolved()` reads through `this.read()` which triggers
			// `update()` on a STALE derived. Without it, awaiting a
			// freshly-constructed derived would queue forever because
			// the source fn never runs.
			if (this.resolved()) {
				resolve(this._unwrap())
				return
			}
			// the last attempt failed and no newer attempt has started:
			// settle now instead of queueing forever
			if (this.rejectedWith !== nothing) {
				reject && reject(this.rejectedWith)
				return
			}
			if (!this.thenCallbacks) this.thenCallbacks = []
			this.thenCallbacks.push(resolve, reject)
		}
		_fireThens() {
			if (this.thenCallbacks) {
				const cbs = this.thenCallbacks
				this.thenCallbacks = undefined
				const wrap = this._unwrap()
				for (let i = 0; i < cbs.length; i += 2) {
					cbs[i](wrap)
				}
			}
		}
		_rejectThens(err) {
			if (this.thenCallbacks) {
				const cbs = this.thenCallbacks
				this.thenCallbacks = undefined
				for (let i = 1; i < cbs.length; i += 2) {
					// a bare `.then(fn)` consumer has no reject side
					cbs[i] && cbs[i](err)
				}
			}
		}
		_unwrap() {
			// Bare read/write callable — no `assign(this)`, so no
			// `then` is carried onto it. JS's await thenability
			// check terminates here.
			return (...args) =>
				args.length ? this.write(args[0]) : this.read()
		}
	}

	// API

	/**
	 * Creates a new root
	 *
	 * @template T
	 * @param {(dispose: () => void) => T} fn
	 * @param {EffectOptions} [options]
	 * @returns {T}
	 */
	function root(fn, options) {
		const root = new Root(Owner, options)
		return runWithOwner(root, () => fn(() => root.dispose()))
	}

	// SIGNAL

	/**
	 * Plain leaf observable shared with Memo/Derived for the
	 * `o.observers` access in doRead/doWrite. observers / observerSlots
	 * start as the EMPTY sentinel so the slot type is always JSArray —
	 * eliminates the undefined→array transition that was making doRead
	 * megamorphic across signal-literal vs Memo vs Derived shapes.
	 */
	class SignalNode {
		/** @type {any} */
		value

		/** @type {Computation[]} */
		observers = EMPTY

		/** @type {number[]} */
		observerSlots = EMPTY

		/**
		 * @param {any} value
		 * @param {SignalOptions<any>} [options]
		 */
		constructor(value, options) {
			this.value = value

			if (options) {
				assign(this, options)
				if (options.equals === false) {
					this.equals = this.equalsFalse
				}
			}
		}

		read = () => {
			if (Listener) doRead(this)
			return this.value
		}

		write = val => {
			if (!this.equals(this.value, val)) {
				this.value = val
				doWrite(this)
				return true
			}
			return false
		}

		update = val => this.write(untrack(() => val(this.value)))

		/** @param {any} a @param {any} b */
		equals(a, b) {
			return a === b
		}

		/** @param {any} a @param {any} b */
		equalsFalse(a, b) {
			return false
		}
	}

	/**
	 * Creates a signal
	 *
	 * @template T
	 * @param {T} [value] - Initial value of the signal
	 * @param {SignalOptions<T>} [options] - Signal options
	 * @returns {Signal<T>}
	 */
	/* #__NO_SIDE_EFFECTS__ */ function signal(value, options) {
		return new SignalNode(value, options)
	}

	/**
	 * Creates an effect
	 *
	 * @template T
	 * @param {() => T} fn
	 * @param {EffectOptions} [options]
	 * @returns {void}
	 */
	function effect(fn, options) {
		new Effect(Owner, fn, options)
	}

	/**
	 * Creates an run once effect
	 *
	 * @template T
	 * @param {() => T} fn
	 * @param {EffectOptions} [options]
	 */
	function track(fn, options) {
		let ran
		new Effect(
			Owner,
			() => {
				if (ran === undefined) {
					ran = null
					fn()
				}
			},
			options,
		)
	}

	/**
	 * Creates a syncEffect
	 *
	 * @template T
	 * @param {() => T} fn
	 * @param {EffectOptions} [options]
	 * @returns {void}
	 */
	function syncEffect(fn, options) {
		new SyncEffect(Owner, fn, options)
	}

	/**
	 * Creates an effect with explicit dependencies
	 *
	 * @template T
	 * @param {() => any} depend - Function that causes tracking
	 * @param {() => T} fn - Function that wont cause tracking
	 * @param {EffectOptions} [options]
	 * @returns {void}
	 */
	function on(depend, fn, options) {
		effect(() => {
			depend()
			untrack(fn)
		}, options)
	}

	/**
	 * Creates a read-only signal from the return value of a function
	 * that automatically updates
	 *
	 * The return type intersects `SignalAccessor<T>` with a phantom `{
	 * readonly memo?: void }` property. The phantom never exists at
	 * runtime — its sole purpose is to give TypeScript more structural
	 * information so it can infer `T` cleanly when memo() is called
	 * inline inside another generic context, e.g. `<For each={memo(()
	 * => [...])}>`. Without it, bidirectional inference between two
	 * generic calls collapses `T` to `unknown`.
	 *
	 * @template T
	 * @param {() => T} fn - Function to re-run when dependencies change
	 * @param {SignalOptions<T>} [options]
	 * @returns {SignalAccessor<T> & { readonly memo?: void }}
	 */
	/* #__NO_SIDE_EFFECTS__ */ function memo(fn, options = undefined) {
		return /** @type {SignalAccessor<T> & { readonly memo?: void }} */ (
			/** @type {unknown} */ (new Memo(Owner, fn, options).read)
		)
	}

	/**
	 * Lazy and writable version of `memo` that unwraps and tracks
	 * functions and promises recursively
	 */
	/* #__NO_SIDE_EFFECTS__ */ const derived =
		/** @type {import('#type/derived.d.ts').derived} */ (
			/** @type {unknown} */ (...fn) =>
				/** @type {import('#type/derived.d.ts').derived} */ (
					/** @type {unknown} */ (new Derived(Owner, fn))
				)
		)

	/**
	 * Batches changes to signals
	 *
	 * @template T
	 * @param {() => T} fn
	 */
	const batch = runUpdates

	/**
	 * Returns current owner
	 *
	 * @returns {Computation}
	 */
	function owner() {
		return Owner
	}

	/**
	 * Runs a function with owner and listener
	 *
	 * @param {Function} fn
	 * @param {Computation} owner
	 * @param {Listener} [listener]
	 */
	function runWith(fn, owner, listener = undefined) {
		if (listener === Listener && owner === Owner) {
			return fn()
		}

		const prevOwner = Owner
		const prevListener = Listener

		Owner = owner
		Listener = listener

		try {
			return fn()
		} finally {
			Owner = prevOwner
			Listener = prevListener
		}
	}
	function runWithOwner(owner, fn) {
		try {
			return runWith(() => runUpdates(fn, true), owner)
		} catch (err) {
			routeError(owner, err)
		}
	}

	/**
	 * Disables tracking for a function
	 *
	 * @template T
	 * @param {() => T} fn - Function to run with tracking disabled
	 * @returns {T}
	 */
	function untrack(fn) {
		if (Listener === undefined) {
			return fn()
		}

		return runWith(fn, Owner)
	}

	/**
	 * Runs a callback on cleanup, returns callback
	 *
	 * @template {() => void} T
	 * @param {T} fn
	 * @returns {T}
	 */
	function cleanup(fn) {
		Owner?.addCleanups(fn)
		return fn
	}

	/**
	 * Runs `fn` and routes any error — synchronous or reactive — from
	 * its descendants to `handler` instead of the console.
	 *
	 * @template T
	 * @param {() => T} fn
	 * @param {(err: unknown) => void} handler
	 * @returns {T | undefined}
	 */
	function catchError(fn, handler) {
		let result
		syncEffect(() => {
			const parentHandler =
				/** @type {((err: unknown) => void) | undefined} */ (
					Owner.context && Owner.context[errorHandlerId]
				)

			const safeHandler = err => {
				try {
					handler(err)
				} catch (handlerErr) {
					if (parentHandler) parentHandler(handlerErr)
					else console.error(handlerErr)
				}
			}

			Owner.context = {
				...Owner.context,
				[errorHandlerId]: safeHandler,
			}
			try {
				result = untrack(fn)
			} catch (err) {
				Owner.disposeOwned()
				safeHandler(err)
			}
		})
		return result
	}

	// UPDATES

	function runTop(node) {
		switch (node.state) {
			case 0 /* CLEAN */:
				{
					break
				}
			case 2 /* CHECK */:
				{
					upstream(node)
					break
				}

			default: {
				const ancestors = []

				do {
					node.state && ancestors.push(node)

					node = node.owner
					// a root, as a `map` row is, has no `updatedAt`: walk past it to the computation owning it
				} while (node && !(node.updatedAt >= Time))

				for (let i = ancestors.length - 1, updates; i >= 0; i--) {
					node = ancestors[i]

					switch (node.state) {
						case 1 /* STALE */:
							{
								node.update()
								break
							}
						case 2 /* CHECK */:
							{
								updates = Updates
								Updates = undefined
								runUpdates(() => upstream(node, ancestors[0]))
								Updates = updates
								break
							}
					}
				}
			}
		}
	}

	// Pools for Updates and Effects. Reused across calls so the array
	// literal sites don't deopt with "Insufficient type feedback for
	// array literal" and V8 keeps a stable JSArray elements kind.
	//
	// Both must be pools, not single scratch arrays. Updates can have
	// multiple arrays alive at once because the save/restore pattern
	// at solid.js:340-343 and solid.js:892-895 deliberately bypasses
	// the `if (Updates) return fn()` early-exit by setting Updates to
	// undefined before re-entering — so the inner runUpdates needs an
	// array independent of the outer's. Effects can also have multiple
	// arrays alive when runEffects iterates the captured queue while
	// nested work queues into a fresh one.
	const _updatesPool = [[]]
	const _effectsPool = [[]]

	// Static helper used by `runUpdates` to drain `Effects` in a fresh
	// nested batch. Replaces the `() => runEffects(effects)` closure
	// that was previously allocated on every top-level batch — heap
	// profile flagged it as a hot small-object allocation. The slot
	// is module-scoped (created once) and is only set immediately
	// before the recursive `runUpdates` call, so there is no risk of
	// re-entrant overwrite: nested `runUpdates` calls hit the
	// `if (Updates) return fn()` early-exit before reaching this
	// path.
	let _pendingEffects
	function _drainEffects() {
		const effects = _pendingEffects
		_pendingEffects = undefined
		runEffects(effects)
	}

	/**
	 * @template T
	 * @param {() => T} fn
	 * @param {boolean} init
	 * @returns {T}
	 */
	function runUpdates(fn, init = false) {
		if (Updates) {
			return fn()
		}

		let wait = false

		let myUpdates
		if (!init) {
			myUpdates = Updates = _updatesPool.pop() || []
		}

		let myEffects
		if (Effects) {
			wait = true
		} else {
			myEffects = Effects = _effectsPool.pop() || []
		}

		Time++

		try {
			const res = fn()

			if (Updates) {
				// indexed with a live `length` read — computations queued
				// during the flush must still be visited
				const updates = Updates
				for (let i = 0; i < updates.length; i++) {
					runTop(updates[i])
				}
			}
			Updates = undefined

			if (!wait) {
				const effects = Effects
				Effects = undefined
				if (effects.length) {
					_pendingEffects = effects
					runUpdates(_drainEffects)
				}
			}

			return res
		} catch (err) {
			/**
			 * `fn` threw, but writes made before the throw are already
			 * committed. Flush the queued memos so their values stay
			 * consistent with their sources, and reset the discarded
			 * effects to CLEAN so the next write re-queues them —
			 * `_markObservers` only queues CLEAN observers, so a
			 * discarded STALE/CHECK effect would otherwise never run
			 * again. Effects miss this failed batch and recover on the
			 * next write.
			 */
			if (Updates) {
				const updates = Updates
				for (let i = 0; i < updates.length; i++) {
					runTop(updates[i])
				}
			}
			Updates = undefined

			if (!wait) {
				Effects = undefined
			}
			if (myEffects) {
				for (const effect of myEffects) {
					effect.state = 0 /* CLEAN */
				}
			}

			throw err
		} finally {
			if (myUpdates) {
				myUpdates.length = 0
				_updatesPool.push(myUpdates)
			}
			if (myEffects) {
				myEffects.length = 0
				_effectsPool.push(myEffects)
			}
		}
	}

	function runEffects(queue) {
		let userLength = 0
		for (let i = 0; i < queue.length; i++) {
			const effect = queue[i]
			if (effect.user) {
				queue[userLength++] = effect
			} else {
				runTop(effect)
			}
		}

		for (let i = 0; i < userLength; i++) {
			runTop(queue[i])
		}
	}

	function upstream(node, ignore) {
		node.state = 0 /* CLEAN */

		const sources = node.sources
		for (let i = 0; i < sources.length; i++) {
			const source = sources[i]
			if (source.sources) {
				switch (source.state) {
					case 1 /* STALE */:
						{
							if (source !== ignore && source.updatedAt < Time) {
								runTop(source)
							}
							break
						}
					case 2 /* CHECK */:
						{
							upstream(source, ignore)
							break
						}
				}
			}
		}
	}

	function downstream(node) {
		const observers = node.observers
		for (let i = 0; i < observers.length; i++) {
			const observer = observers[i]
			if (observer.state === 0 /* CLEAN */) {
				observer.state = 2 /* CHECK */
				observer.queue()
				observer.observers && downstream(observer)
			}
		}
	}

	/**
	 * Creates a context and returns a function to get or set the value
	 *
	 * @template T
	 * @param {T} [defaultValue] - Default value for the context
	 * @returns {Context<T>}
	 */
	/* #__NO_SIDE_EFFECTS__ */ function context(
		defaultValue = undefined,
	) {
		const id = Symbol()

		/**
		 * @overload Runs `fn` with the full context value
		 * @param {T} newValue - New value for the context
		 * @param {() => JSX.Element} fn - Callback to run with the new
		 *   context value
		 * @returns {JSX.Element} Context value
		 */
		/**
		 * @overload Runs `fn` with a partial override of the context
		 * @param {Partial<T>} newValue - Partial override
		 * @param {() => JSX.Element} fn - Callback to run with the new
		 *   context value
		 * @returns {JSX.Element} Context value
		 */
		/**
		 * @overload Gets the context value
		 * @returns {T} Context value
		 */
		function useContext(newValue, fn) {
			if (newValue === undefined) {
				return Owner?.context && Owner.context[id] !== undefined
					? Owner.context[id]
					: defaultValue
			} else {
				let ret
				syncEffect(() => {
					Owner.context = {
						...Owner.context,
						[id]: newValue,
					}
					ret = untrack(fn)
				})
				return ret
			}
		}

		/**
		 * Sets the `value` for the context
		 *
		 * @param {object} props
		 * @param {Partial<T> | { [K in keyof T]?: Accessor<T[K]> }} props.value
		 * @param {JSX.Element} [props.children]
		 * @returns {JSX.Element}
		 * @url https://pota.quack.uy/context
		 */
		useContext.Provider = props =>
			useContext(/** @type {Partial<T>} */ (props.value), () =>
				// @ts-expect-error `toHTML` is attached by renderer.js at module init
				context.toHTML(props.children),
			)

		/**
		 * Maps context following `parent` property (if any). When `true`
		 * is returned from the callback it stops walking.
		 *
		 * @param {(context: T) => boolean | void} callback
		 * @param {T} [context]
		 * @returns {boolean}
		 */
		useContext.walk = (callback, context) =>
			walkParents(context || useContext(), 'parent', callback)

		return useContext
	}

	/**
	 * Returns an owned function, that will only run if the owner wasnt
	 * dispose already. `onCancel` will run if the owner of the owned
	 * function is disposed, and wont run if the owned function runs.
	 *
	 * @template T
	 * @template A
	 * @param {((...args: A[]) => T) | Function} cb
	 * @param {() => void} [onCancel]
	 */
	const owned = (cb, onCancel) => {
		if (cb) {
			const o = Owner

			/**
			 * Canceling prevent the callback from running and runs
			 * `onCancel` if provided.
			 */
			let cleaned

			cleanup(() => {
				// only run onCancel when actually is canceled
				onCancel && cleaned === undefined && onCancel()
				cleaned = null
			})

			return (...args) => {
				// if the function runs, then it wont be canceled
				onCancel = null

				// only run callback when owner wasnt disposed
				return cleaned !== null && runWithOwner(o, () => cb(...args))
			}
		}
		return noop
	}

	/**
	 * Unwraps and tracks functions and promises recursively providing
	 * the result to a callback
	 *
	 * @template T
	 * @param {Resolvable<T>} value
	 * @param {(value: T) => void} fn
	 */
	function withValue(
		value,
		fn,
		writeDefaultValue = noop,
		wroteValue = undefined,
		onReject = undefined,
	) {
		// `wroteValue` is lazily allocated INSIDE the branches that
		// need it. The terminal `fn(value)` path is the common case
		// (every reactive prop assignment for a primitive/element
		// value goes through it) — making the default an eager
		// allocated `{ value: false }` per call, even for the terminal
		// path that never reads it. Lazy init keeps that hot path
		// allocation-free.
		if (isFunction(value)) {
			// TODO maybe change this to be a memo

			if (wroteValue === undefined) wroteValue = { value: false }

			syncEffect(() =>
				withValue(
					value(),
					fn,
					writeDefaultValue,
					wroteValue,
					onReject,
				),
			)
		} else if (isArray(value)) {
			// TODO maybe do same for objects ...

			// when empty it should update too
			if (value.length === 0) {
				fn(value)
				return
			}

			if (wroteValue === undefined) wroteValue = { value: false }

			/**
			 * Items resolve into a copy — the caller's array is never
			 * mutated, so a shared/reused array stays reactive for every
			 * consumer. `fn` first fires once every slot has resolved
			 * (promises included); from then on, any reactive item
			 * re-fires `fn` with the updated copy. `done` guards the
			 * countdown per slot: a reactive item re-running while other
			 * slots are still pending only refreshes its slot.
			 */
			const copy = /** @type {T & unknown[]} */ (
				new Array(value.length)
			)
			const done = new Array(value.length)
			let pending = value.length

			for (let i = 0; i < value.length; i++) {
				withValue(
					value[i],
					item => {
						copy[i] = item
						if (pending === 0) {
							fn(copy)
						} else if (!done[i]) {
							done[i] = true
							if (--pending === 0) {
								fn(copy)
							}
						}
					},
					writeDefaultValue,
					wroteValue,
					onReject,
				)
			}
		} else if (isPromise(value)) {
			if (wroteValue === undefined) wroteValue = { value: false }

			const remove = asyncTracking.add()
			/**
			 * WriteDefaultValue is used to avoid a double write. If the
			 * value has no promises, then it will be a native value or a
			 * function, which will resolve without having to wait.
			 *
			 * In case of promises, the value is resolved at a later point
			 * in time, so we need an intermediate default
			 */
			!wroteValue.value && writeDefaultValue()
			wroteValue.value = true

			value.then(
				owned(value => {
					remove()
					withValue(
						value,
						fn,
						writeDefaultValue,
						wroteValue,
						onReject,
					)
				}, remove),
				owned(err => {
					remove()
					// `onReject` observes the rejection (Derived uses it
					// to settle awaiters); the throw still routes the
					// error to the boundary either way
					onReject && onReject(err)
					throw err
				}, remove),
			)
		} else {
			fn(value)
		}
	}

	/**
	 * Unwraps functions and promises recursively canceling if owner
	 * gets disposed
	 */
	const resolve = (value, cbs) =>
		isFunction(value)
			? track(() => resolve(getValue(value), cbs))
			: isPromise(value)
				? value.then(
						owned(value => resolve(value, cbs)),
						owned(err => {
							throw err
						}),
					)
				: cbs.length
					? resolve(() => cbs[0](value), cbs.slice(1))
					: value

	/**
	 * Unwraps functions and promises recursively canceling if owner
	 * gets disposed
	 *
	 * @type {import('#type/action.d.ts').action}
	 */
	const action = (...cbs) =>
		owned((...args) => {
			resolve(() => cbs[0](...args), cbs.slice(1))
		})

	/** Utilities exposed for tracking async work from user-land. */

	const asyncTracking = (() => {
		let added = false
		let fns = []
		let count = 0

		function add() {
			count++
			let removed
			return () => {
				if (removed === undefined) {
					removed = null
					--count === 0 && queue()
				}
			}
		}

		function ready(fn) {
			fns.push(owned(fn))
			queue()
		}

		function queue() {
			if (!added && fns.length) {
				added = true
				queueMicrotask(() => queueMicrotask(() => run()))
			}
		}
		function run() {
			added = false

			if (count === 0) {
				const cbs = fns.slice()
				fns.length = 0
				call(cbs)
			}
		}
		return { add, ready }
	})()

	/** Suspense */
	class createSuspenseContext {
		s = signal(false)
		c = 0
		add() {
			this.c++
			const asyncRemove = asyncTracking.add()
			let removed
			return () => {
				if (removed === undefined) {
					removed = null
					if (--this.c === 0) {
						this.s.write(true)
					}
					asyncRemove()
				}
			}
		}
		isEmpty() {
			return this.c === 0
		}
	}

	const useSuspense = context(new createSuspenseContext())

	// export

	/** Returns the current reactive listener, if any. */
	function listener() {
		return Listener
	}

	return {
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
	}
}
