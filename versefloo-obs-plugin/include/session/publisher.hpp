// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <utility>
#include <vector>

namespace versefloo {

/// Ends its subscription when reset or destroyed. After reset() returns, the callback is not running
/// and never runs again, so its owner can be destroyed safely. The one exception is reset() called
/// from inside that same callback: it returns at once, and the callback finishes its current run.
///
/// Because reset() can wait for a running callback, callbacks must be short, and must never wait for
/// another thread. Do not call reset() while holding a lock that the callback needs. Declare a
/// Subscription last in a class, so it ends before the members its callback uses.
class Subscription {
public:
	Subscription() = default;
	explicit Subscription(std::function<void()> cancel) : cancel_(std::move(cancel)) {}
	Subscription(const Subscription &) = delete;
	Subscription &operator=(const Subscription &) = delete;
	Subscription(Subscription &&other) noexcept : cancel_(std::exchange(other.cancel_, nullptr)) {}
	Subscription &operator=(Subscription &&other) noexcept
	{
		if (this != &other) {
			reset();
			cancel_ = std::exchange(other.cancel_, nullptr);
		}
		return *this;
	}
	~Subscription() { reset(); }

	void reset()
	{
		if (auto cancel = std::exchange(cancel_, nullptr))
			cancel();
	}

private:
	std::function<void()> cancel_;
};

/// Sends values to subscribers on the thread that calls publish(). All methods are thread-safe, and
/// a subscription may outlive its publisher.
template<typename T> class Publisher {
public:
	using Callback = std::function<void(const T &)>;

	[[nodiscard]] Subscription subscribe(Callback callback)
	{
		auto slot = std::make_shared<Slot>(std::move(callback));
		uint64_t id = 0;
		{
			std::lock_guard lock(shared_->mutex);
			id = shared_->next_id++;
			shared_->entries.emplace(id, slot);
		}
		return Subscription([weak = std::weak_ptr<Shared>(shared_), slot, id] {
			if (auto shared = weak.lock()) {
				std::lock_guard lock(shared->mutex);
				shared->entries.erase(id);
			}
			// waits for a callback on another thread; the lock is recursive, so one on this thread is fine
			std::lock_guard lock(slot->mutex);
			slot->active = false;
			if (slot->depth == 0)
				slot->callback = nullptr; // release what it captured, unless it is running now
		});
	}

	void publish(const T &value)
	{
		std::vector<std::shared_ptr<Slot>> entries;
		{
			std::lock_guard lock(shared_->mutex);
			entries.reserve(shared_->entries.size());
			for (const auto &entry : shared_->entries)
				entries.push_back(entry.second);
		}
		for (const auto &slot : entries) {
			std::lock_guard lock(slot->mutex);
			if (!slot->active)
				continue;
			Running running(*slot);
			slot->callback(value);
		}
	}

	size_t size() const
	{
		std::lock_guard lock(shared_->mutex);
		return shared_->entries.size();
	}

private:
	struct Slot {
		explicit Slot(Callback c) : callback(std::move(c)) {}
		std::recursive_mutex mutex;
		Callback callback;
		bool active = true;
		int depth = 0;
	};

	/// Keeps the count right even if a callback throws.
	struct Running {
		explicit Running(Slot &s) : slot(s) { slot.depth++; }
		~Running()
		{
			if (--slot.depth == 0 && !slot.active)
				slot.callback = nullptr;
		}
		Running(const Running &) = delete;
		Running &operator=(const Running &) = delete;
		Slot &slot;
	};

	struct Shared {
		std::mutex mutex;
		std::map<uint64_t, std::shared_ptr<Slot>> entries;
		uint64_t next_id = 1;
	};

	std::shared_ptr<Shared> shared_ = std::make_shared<Shared>();
};

} // namespace versefloo
