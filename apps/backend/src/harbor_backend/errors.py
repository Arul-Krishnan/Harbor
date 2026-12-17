"""Domain errors mapped to the API error envelope."""


class HarborError(Exception):
    code = "harbor_error"
    status = 500

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class InvalidProjectPath(HarborError):
    code = "invalid_path"
    status = 400


class ProjectNotFound(HarborError):
    code = "project_not_found"
    status = 404


class InvalidIdentifier(HarborError):
    code = "invalid_request"
    status = 400
