"""Shared application errors for Task and Artifact paths."""


class AppError(Exception):
    def __init__(self, status, code, category, message):
        super().__init__(message)
        self.status = status
        self.code = code
        self.category = category
