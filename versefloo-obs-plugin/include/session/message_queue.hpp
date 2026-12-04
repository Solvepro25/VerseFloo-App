// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once

#include <condition_variable>
#include <cstddef>
#include <deque>
#include <mutex>
#include <optional>
#include <utility>

namespace versefloo {

/// Bounded queue between threads. Adding never waits for space: a full queue refuses the item.
/// It uses a short lock, so OBS's audio callback must use a lock-free queue instead.
template<typename T> class MessageQueue {
public:
	explicit MessageQueue(size_t capacity) : capacity_(capacity) {}
	MessageQueue(const MessageQueue &) = delete;
	MessageQueue &operator=(const MessageQueue &) = delete;

	/// False when the queue is full or closed.
	bool try_push(T value)
	{
		{
			std::lock_guard lock(mutex_);
			if (closed_ || items_.size() >= capacity_)
				return false;
			items_.push_back(std::move(value));
		}
		ready_.notify_one();
		return true;
	}

	/// Waits for an item. Returns nothing once the queue is closed and empty.
	std::optional<T> pop()
	{
		std::unique_lock lock(mutex_);
		ready_.wait(lock, [this] { return closed_ || !items_.empty(); });
		if (items_.empty())
			return std::nullopt;
		std::optional<T> value(std::move(items_.front()));
		items_.pop_front();
		return value;
	}

	/// Refuses new items and wakes waiting threads. Items already queued are still delivered.
	void close()
	{
		{
			std::lock_guard lock(mutex_);
			closed_ = true;
		}
		ready_.notify_all();
	}

private:
	const size_t capacity_;
	std::mutex mutex_;
	std::condition_variable ready_;
	std::deque<T> items_;
	bool closed_ = false;
};

} // namespace versefloo
