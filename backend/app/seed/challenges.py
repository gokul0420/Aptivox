"""Seed challenges: statements, tests, reference solutions and bug mutations."""

from __future__ import annotations

import random


def _starter_py(sig: str) -> str:
    return f"{sig}\n    pass\n"


def _large_top_k() -> tuple[list[int], int, list[int]]:
    nums: list[int] = []
    for value in range(1, 301):
        nums.extend([value] * value)
    random.Random(7).shuffle(nums)
    return nums, 5, [300, 299, 298, 297, 296]


def _large_lru() -> tuple[list, list]:
    ops: list[str] = ["LRUCache"]
    params: list[list[int]] = [[5000]]
    expected: list[int | None] = [None]
    for i in range(20000):
        ops.append("put")
        params.append([i, i])
        expected.append(None)
    for key, value in ((14999, -1), (15000, 15000), (19999, 19999)):
        ops.append("get")
        params.append([key])
        expected.append(value)
    return [ops, params], expected


TWO_SUM = {
    "slug": "two-sum",
    "title": "Two Sum",
    "difficulty": "easy",
    "time_limit_minutes": None,
    "token_budget": 8000,
    "mode": "function",
    "comparator": "sorted",
    "param_names": ["nums", "target"],
    "statement": (
        "Given an array of integers `nums` and an integer `target`, return the indices of the two numbers "
        "that add up to `target`.\n\nEach input has exactly one solution, and you may not use the same element twice. "
        "Return the two indices in any order."
    ),
    "constraints": [
        "2 <= nums.length <= 10^4",
        "-10^9 <= nums[i] <= 10^9",
        "-10^9 <= target <= 10^9",
        "Exactly one valid answer exists",
        "Aim for better than O(n^2) time",
    ],
    "samples": [
        {"input": "nums = [2, 7, 11, 15], target = 9", "output": "[0, 1]", "explanation": "nums[0] + nums[1] == 9"},
        {"input": "nums = [3, 2, 4], target = 6", "output": "[1, 2]", "explanation": None},
    ],
    "languages": ["python", "javascript"],
    "signatures": {
        "python": {"entry": "two_sum", "starter": _starter_py("def two_sum(nums: list[int], target: int) -> list[int]:")},
        "javascript": {"entry": "twoSum", "starter": "function twoSum(nums, target) {\n  \n}\n"},
    },
    "reference": {
        "python": (
            "def two_sum(nums: list[int], target: int) -> list[int]:\n"
            "    seen: dict[int, int] = {}\n"
            "    for i, value in enumerate(nums):\n"
            "        need = target - value\n"
            "        if need in seen:\n"
            "            return [seen[need], i]\n"
            "        seen[value] = i\n"
            "    return []\n"
        ),
        "javascript": (
            "function twoSum(nums, target) {\n"
            "  const seen = new Map();\n"
            "  for (let i = 0; i < nums.length; i++) {\n"
            "    const need = target - nums[i];\n"
            "    if (seen.has(need)) return [seen.get(need), i];\n"
            "    seen.set(nums[i], i);\n"
            "  }\n"
            "  return [];\n"
            "}\n"
        ),
    },
    "required_specifics": [
        {"label": "Return indices, not values", "any": ["indices", "index", "positions"]},
        {"label": "No element used twice", "any": ["same element", "twice", "reuse", "distinct", "exactly one"]},
        {"label": "Hash map or O(n) approach", "any": ["hash", "dict", "map", "o(n)", "linear"]},
        {"label": "Negative numbers or duplicates", "any": ["negative", "duplicate"]},
    ],
    "tests": {
        "public": [
            {"name": "Basic pair at the start", "category": "basic", "args": [[2, 7, 11, 15], 9], "expected": [0, 1]},
            {"name": "Pair in the middle", "category": "basic", "args": [[3, 2, 4], 6], "expected": [1, 2]},
            {"name": "Duplicate values", "category": "duplicates", "args": [[3, 3], 6], "expected": [0, 1]},
            {"name": "All negative numbers", "category": "negatives", "args": [[-1, -2, -3, -4, -5], -8], "expected": [2, 4]},
            {"name": "Pair at the end", "category": "boundary", "args": [[1, 5, 9, 13, 20], 33], "expected": [3, 4]},
        ],
        "hidden": [
            {"name": "Zeros", "category": "edge", "args": [[0, 4, 3, 0], 0], "expected": [0, 3]},
            {"name": "Extreme values", "category": "bounds", "args": [[1000000000, -1000000000, 7, 3], 10], "expected": [2, 3]},
            {"name": "First and last element", "category": "boundary", "args": [[5, 1, 2, 3, 4, 6], 11], "expected": [0, 5]},
            {"name": "Mixed signs summing to zero", "category": "negatives", "args": [[-3, 4, 3, 90], 0], "expected": [0, 2]},
            {"name": "Large input, 10,000 values", "category": "performance", "args": [list(range(1, 10001)), 19999], "expected": [9998, 9999]},
        ],
    },
    "mutations": [
        {
            "name": "Flipped arithmetic",
            "description": "A subtraction becomes an addition, so the complement lookup searches for the wrong value.",
            "language": "python",
            "operators": [{"op": "arith_sign_flip"}, {"op": "range_off_by_one"}, {"op": "eq_flip"}, {"op": "comparison_strict"}],
        },
        {
            "name": "Flipped arithmetic",
            "description": "A subtraction becomes an addition, so the complement lookup searches for the wrong value.",
            "language": "javascript",
            "operators": [{"op": "arith_sign_flip"}, {"op": "comparison_strict"}, {"op": "strict_eq_flip"}],
        },
    ],
}

VALID_PARENTHESES = {
    "slug": "valid-parentheses",
    "title": "Valid Parentheses",
    "difficulty": "easy",
    "time_limit_minutes": None,
    "token_budget": 8000,
    "mode": "function",
    "comparator": "exact",
    "param_names": ["s"],
    "statement": (
        "Given a string `s` containing only the characters `(`, `)`, `{`, `}`, `[` and `]`, determine whether it is valid.\n\n"
        "A string is valid when every open bracket is closed by the same type of bracket, brackets close in the correct order, "
        "and every closing bracket has a matching open bracket."
    ),
    "constraints": ["1 <= s.length <= 10^4", "s contains only bracket characters", "Aim for O(n) time"],
    "samples": [
        {"input": 's = "()[]{}"', "output": "true", "explanation": None},
        {"input": 's = "(]"', "output": "false", "explanation": "The closing bracket type does not match."},
    ],
    "languages": ["python", "javascript"],
    "signatures": {
        "python": {"entry": "is_valid", "starter": _starter_py("def is_valid(s: str) -> bool:")},
        "javascript": {"entry": "isValid", "starter": "function isValid(s) {\n  \n}\n"},
    },
    "reference": {
        "python": (
            "def is_valid(s: str) -> bool:\n"
            "    pairs = {')': '(', ']': '[', '}': '{'}\n"
            "    stack: list[str] = []\n"
            "    for ch in s:\n"
            "        if ch in pairs:\n"
            "            if not stack or stack.pop() != pairs[ch]:\n"
            "                return False\n"
            "        else:\n"
            "            stack.append(ch)\n"
            "    return not stack\n"
        ),
        "javascript": (
            "function isValid(s) {\n"
            "  const pairs = { ')': '(', ']': '[', '}': '{' };\n"
            "  const stack = [];\n"
            "  for (const ch of s) {\n"
            "    if (ch in pairs) {\n"
            "      if (stack.length === 0 || stack.pop() !== pairs[ch]) return false;\n"
            "    } else {\n"
            "      stack.push(ch);\n"
            "    }\n"
            "  }\n"
            "  return stack.length === 0;\n"
            "}\n"
        ),
    },
    "required_specifics": [
        {"label": "All three bracket types", "any": ["curly", "square", "{", "[", "three types", "all types"]},
        {"label": "Stack approach", "any": ["stack"]},
        {"label": "Unclosed or extra brackets", "any": ["unclosed", "unbalanced", "extra", "leftover", "empty stack", "closing first"]},
        {"label": "Order of closing", "any": ["order", "nested", "interleav"]},
    ],
    "tests": {
        "public": [
            {"name": "Single pair", "category": "basic", "args": ["()"], "expected": True},
            {"name": "Three pairs in sequence", "category": "basic", "args": ["()[]{}"], "expected": True},
            {"name": "Mismatched types", "category": "mismatch", "args": ["(]"], "expected": False},
            {"name": "Nested brackets", "category": "nesting", "args": ["([{}])"], "expected": True},
            {"name": "Interleaved brackets", "category": "order", "args": ["([)]"], "expected": False},
        ],
        "hidden": [
            {"name": "Unclosed open bracket", "category": "unbalanced", "args": ["("], "expected": False},
            {"name": "Closing bracket first", "category": "unbalanced", "args": ["]"], "expected": False},
            {"name": "Valid prefix with trailing open", "category": "unbalanced", "args": ["{[]}("], "expected": False},
            {"name": "Deep nesting", "category": "nesting", "args": ["(((((())))))"], "expected": True},
            {"name": "Long valid string, 12,000 chars", "category": "performance", "args": ["([]{})" * 2000], "expected": True},
        ],
    },
    "mutations": [
        {
            "name": "Dropped negation",
            "description": "The final emptiness check loses its negation, so balanced strings are reported invalid.",
            "language": "python",
            "operators": [{"op": "drop_not_in_return"}, {"op": "swap_bool_returns"}, {"op": "eq_flip"}],
        },
        {
            "name": "Inverted equality",
            "description": "A strict equality check is inverted.",
            "language": "javascript",
            "operators": [{"op": "strict_eq_flip"}, {"op": "swap_bool_returns"}],
        },
    ],
}

_big_nums, _big_k, _big_expected = _large_top_k()

TOP_K = {
    "slug": "top-k-frequent-elements",
    # Seeded as a draft: the demo starts with the admin reviewing, validating and launching it.
    "active": False,
    "title": "Top K Frequent Elements",
    "difficulty": "medium",
    "time_limit_minutes": 30,
    "token_budget": 12000,
    "mode": "function",
    "comparator": "unordered",
    "param_names": ["nums", "k"],
    "statement": (
        "Given an integer array `nums` and an integer `k`, return the `k` most frequent elements. "
        "You may return the answer in any order.\n\nThe answer is guaranteed to be unique: there are no ties at the k-th position."
    ),
    "constraints": [
        "1 <= nums.length <= 10^5",
        "-10^4 <= nums[i] <= 10^4",
        "1 <= k <= number of unique elements",
        "The answer is unique",
        "Aim for better than O(n log n) time",
    ],
    "samples": [
        {"input": "nums = [1, 1, 1, 2, 2, 3], k = 2", "output": "[1, 2]", "explanation": None},
        {"input": "nums = [1], k = 1", "output": "[1]", "explanation": None},
    ],
    "languages": ["python", "javascript"],
    "signatures": {
        "python": {"entry": "top_k_frequent", "starter": _starter_py("def top_k_frequent(nums: list[int], k: int) -> list[int]:")},
        "javascript": {"entry": "topKFrequent", "starter": "function topKFrequent(nums, k) {\n  \n}\n"},
    },
    "reference": {
        "python": (
            "from collections import Counter\n"
            "import heapq\n\n\n"
            "def top_k_frequent(nums: list[int], k: int) -> list[int]:\n"
            "    counts = Counter(nums)\n"
            "    return [value for value, _ in heapq.nlargest(k, counts.items(), key=lambda item: item[1])]\n"
        ),
        "javascript": (
            "function topKFrequent(nums, k) {\n"
            "  const counts = new Map();\n"
            "  for (const n of nums) counts.set(n, (counts.get(n) || 0) + 1);\n"
            "  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, k).map(([v]) => v);\n"
            "}\n"
        ),
    },
    "required_specifics": [
        {"label": "k most frequent by count", "any": ["frequen", "count", "occurr", "most common"]},
        {"label": "Any order or unique answer", "any": ["any order", "order does not", "unique", "tie"]},
        {"label": "Better than O(n log n): heap or bucket sort", "any": ["heap", "bucket", "o(n log k)", "o(n)", "linear"]},
        {"label": "Negative numbers", "any": ["negative"]},
        {"label": "k equal to unique count", "any": ["k equals", "all unique", "number of unique", "k is"]},
    ],
    "tests": {
        "public": [
            {"name": "Sample with k = 2", "category": "basic", "args": [[1, 1, 1, 2, 2, 3], 2], "expected": [1, 2]},
            {"name": "Single element", "category": "edge", "args": [[1], 1], "expected": [1]},
            {"name": "k = 1 with a clear winner", "category": "basic", "args": [[4, 4, 4, 5, 5, 6, 6, 6, 6], 1], "expected": [6]},
            {"name": "Negative values", "category": "negatives", "args": [[-1, -1, -2, -2, -2, 3], 2], "expected": [-2, -1]},
            {"name": "k = 3 of 4 unique values", "category": "basic", "args": [[7, 7, 8, 8, 8, 9, 9, 9, 9, 10], 3], "expected": [9, 8, 7]},
        ],
        "hidden": [
            {"name": "k equals the number of unique values", "category": "boundary", "args": [[1, 2, 3, 1, 2, 1], 3], "expected": [1, 2, 3]},
            {"name": "Zero and negatives", "category": "negatives", "args": [[0, 0, 0, -5, -5, 7], 2], "expected": [0, -5]},
            {"name": "Interleaved input order", "category": "ordering", "args": [[5, 3, 5, 3, 5, 2, 2, 2, 2], 2], "expected": [2, 5]},
            {"name": "One repeated value", "category": "edge", "args": [[9, 9, 9, 9], 1], "expected": [9]},
            {"name": "Large input, 45,150 values", "category": "performance", "args": [_big_nums, _big_k], "expected": _big_expected},
        ],
    },
    "mutations": [
        {
            "name": "Off-by-one on k",
            "description": "The number of returned elements is reduced by one, or the selection order is flipped.",
            "language": "python",
            "operators": [
                {"op": "call_arg_off_by_one", "params": {"names": ["nlargest", "most_common"]}},
                {"op": "slice_off_by_one"},
                {"op": "reverse_flag"},
                {"op": "comparison_strict"},
                {"op": "range_off_by_one"},
            ],
        },
        {
            "name": "Off-by-one on k",
            "description": "The slice that selects the top k elements returns one element fewer.",
            "language": "javascript",
            "operators": [{"op": "slice_off_by_one"}, {"op": "comparison_strict"}, {"op": "arith_sign_flip"}],
        },
    ],
}

_lru_large_args, _lru_large_expected = _large_lru()

LRU = {
    "slug": "lru-cache",
    "title": "LRU Cache",
    "difficulty": "hard",
    "time_limit_minutes": None,
    "token_budget": 17000,
    "mode": "class",
    "comparator": "exact",
    "param_names": ["operations", "arguments"],
    "statement": (
        "Design a data structure that follows the constraints of a Least Recently Used (LRU) cache.\n\n"
        "Implement the `LRUCache` class:\n\n"
        "- `LRUCache(capacity)` initializes the cache with a positive capacity.\n"
        "- `get(key)` returns the value of the key if it exists, otherwise `-1`.\n"
        "- `put(key, value)` updates the value if the key exists, otherwise adds the pair. "
        "If the number of keys exceeds the capacity, evict the least recently used key.\n\n"
        "Both `get` and `put` must run in O(1) average time. Tests call the class with a list of operations and their arguments."
    ),
    "constraints": [
        "1 <= capacity <= 5000",
        "0 <= key <= 10^5",
        "0 <= value <= 10^5",
        "At most 2 * 10^4 calls to get and put",
        "get and put must be O(1) on average",
    ],
    "samples": [
        {
            "input": 'ops = ["LRUCache","put","put","get","put","get"], args = [[2],[1,1],[2,2],[1],[3,3],[2]]',
            "output": "[null, null, null, 1, null, -1]",
            "explanation": "put(3, 3) evicts key 2 because key 1 was used more recently.",
        }
    ],
    "languages": ["python", "javascript"],
    "signatures": {
        "python": {
            "entry": "LRUCache",
            "starter": (
                "class LRUCache:\n"
                "    def __init__(self, capacity: int):\n"
                "        pass\n\n"
                "    def get(self, key: int) -> int:\n"
                "        pass\n\n"
                "    def put(self, key: int, value: int) -> None:\n"
                "        pass\n"
            ),
        },
        "javascript": {
            "entry": "LRUCache",
            "starter": "class LRUCache {\n  constructor(capacity) {\n  }\n\n  get(key) {\n  }\n\n  put(key, value) {\n  }\n}\n",
        },
    },
    "reference": {
        "python": (
            "from collections import OrderedDict\n\n\n"
            "class LRUCache:\n"
            "    def __init__(self, capacity: int):\n"
            "        self.capacity = capacity\n"
            "        self.cache: OrderedDict[int, int] = OrderedDict()\n\n"
            "    def get(self, key: int) -> int:\n"
            "        if key not in self.cache:\n"
            "            return -1\n"
            "        self.cache.move_to_end(key)\n"
            "        return self.cache[key]\n\n"
            "    def put(self, key: int, value: int) -> None:\n"
            "        if key in self.cache:\n"
            "            self.cache.move_to_end(key)\n"
            "        self.cache[key] = value\n"
            "        if len(self.cache) > self.capacity:\n"
            "            self.cache.popitem(last=False)\n"
        ),
        "javascript": (
            "class LRUCache {\n"
            "  constructor(capacity) {\n"
            "    this.capacity = capacity;\n"
            "    this.map = new Map();\n"
            "  }\n\n"
            "  get(key) {\n"
            "    if (!this.map.has(key)) return -1;\n"
            "    const value = this.map.get(key);\n"
            "    this.map.delete(key);\n"
            "    this.map.set(key, value);\n"
            "    return value;\n"
            "  }\n\n"
            "  put(key, value) {\n"
            "    if (this.map.has(key)) this.map.delete(key);\n"
            "    this.map.set(key, value);\n"
            "    if (this.map.size > this.capacity) this.map.delete(this.map.keys().next().value);\n"
            "  }\n"
            "}\n"
        ),
    },
    "required_specifics": [
        {"label": "O(1) get and put", "any": ["o(1)", "constant time"]},
        {"label": "Evict least recently used", "any": ["evict", "least recently", "lru"]},
        {"label": "get refreshes recency", "any": ["get updates", "refresh", "most recent", "move to end", "move_to_end", "recency"]},
        {"label": "put updates existing keys", "any": ["update", "existing key", "overwrite"]},
        {"label": "Data structure choice", "any": ["ordereddict", "linked list", "hash map", "doubly", "map"]},
    ],
    "tests": {
        "public": [
            {
                "name": "Reference sequence",
                "category": "basic",
                "args": [["LRUCache", "put", "put", "get", "put", "get", "put", "get", "get", "get"], [[2], [1, 1], [2, 2], [1], [3, 3], [2], [4, 4], [1], [3], [4]]],
                "expected": [None, None, None, 1, None, -1, None, -1, 3, 4],
            },
            {
                "name": "Capacity of one",
                "category": "edge",
                "args": [["LRUCache", "put", "get", "put", "get", "get"], [[1], [2, 1], [2], [3, 2], [2], [3]]],
                "expected": [None, None, 1, None, -1, 2],
            },
            {
                "name": "put overwrites an existing key",
                "category": "update",
                "args": [["LRUCache", "put", "put", "put", "get", "get"], [[2], [1, 1], [2, 2], [1, 10], [1], [2]]],
                "expected": [None, None, None, None, 10, 2],
            },
            {
                "name": "get refreshes recency",
                "category": "recency",
                "args": [["LRUCache", "put", "put", "get", "put", "get", "get", "get"], [[2], [1, 1], [2, 2], [1], [3, 3], [1], [2], [3]]],
                "expected": [None, None, None, 1, None, 1, -1, 3],
            },
            {
                "name": "Miss on an empty cache",
                "category": "edge",
                "args": [["LRUCache", "get", "put", "get"], [[2], [5], [5, 50], [5]]],
                "expected": [None, -1, None, 50],
            },
        ],
        "hidden": [
            {
                "name": "put refreshes recency",
                "category": "recency",
                "args": [["LRUCache", "put", "put", "put", "put", "get", "get"], [[2], [1, 1], [2, 2], [1, 100], [3, 3], [2], [1]]],
                "expected": [None, None, None, None, None, -1, 100],
            },
            {
                "name": "Capacity of three",
                "category": "basic",
                "args": [["LRUCache", "put", "put", "put", "get", "put", "get", "get", "get", "get"], [[3], [1, 1], [2, 2], [3, 3], [1], [4, 4], [2], [3], [1], [4]]],
                "expected": [None, None, None, None, 1, None, -1, 3, 1, 4],
            },
            {
                "name": "Zero keys and values",
                "category": "edge",
                "args": [["LRUCache", "put", "get", "put", "get"], [[1], [0, 0], [0], [1, 0], [0]]],
                "expected": [None, None, 0, None, -1],
            },
            {
                "name": "Repeated gets",
                "category": "recency",
                "args": [["LRUCache", "put", "put", "get", "get", "get", "put", "get"], [[2], [1, 1], [2, 2], [2], [2], [1], [3, 3], [2]]],
                "expected": [None, None, None, 2, 2, 1, None, -1],
            },
            {"name": "20,000 puts at capacity 5,000", "category": "performance", "args": _lru_large_args, "expected": _lru_large_expected},
        ],
    },
    "mutations": [
        {
            "name": "Early eviction",
            "description": "The capacity check becomes non-strict, so the cache evicts one entry too early.",
            "language": "python",
            "operators": [
                {"op": "comparison_strict"},
                {"op": "popitem_last_flip"},
                {"op": "drop_call_statement", "params": {"names": ["move_to_end"]}},
            ],
        },
        {
            "name": "Early eviction",
            "description": "The capacity check becomes non-strict, so the cache evicts one entry too early.",
            "language": "javascript",
            "operators": [{"op": "comparison_strict"}, {"op": "strict_eq_flip"}],
        },
    ],
}

CHALLENGES = [TWO_SUM, VALID_PARENTHESES, TOP_K, LRU]
